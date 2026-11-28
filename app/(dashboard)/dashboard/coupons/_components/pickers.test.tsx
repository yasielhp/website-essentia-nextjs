import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { MultiOptionSelect } from "@/components/ui/multi-option-select";
import { buildScopeOptions } from "@/lib/coupons/scope-options";
import { serviceOptions, tierOptions } from "@/lib/coupons/select-options";
import { ScopePicker } from "./scope-picker";
import type { ScopeLoad } from "./use-coupon-data";
import { WhoPicker } from "./who-picker";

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

const picker = (
  extra: Partial<React.ComponentProps<typeof WhoPicker>> = {},
  locale: "es" | "en" = "es",
) =>
  render(
    <WhoPicker
      who="everyone"
      hasCustom={false}
      newClients
      newsletterOnly={false}
      segmentId=""
      segments={{ status: "idle" }}
      disabled={false}
      onWho={() => {}}
      onNewClients={() => {}}
      onNewsletterOnly={() => {}}
      onSegment={() => {}}
      onRetrySegments={() => {}}
      {...extra}
    />,
    locale,
  );

/** The values of the radios of the group, in order. */
const radios = (html: string) =>
  [...html.matchAll(/<input type="radio"[^>]*value="([^"]+)"/g)].map(
    (m) => m[1]!,
  );

describe("the choices of who can use a coupon", () => {
  test("everyone, conditions and a segment are always offered", () => {
    expect(radios(picker())).toEqual(["everyone", "conditions", "segment"]);
  });

  test("custom conditions stay a choice for as long as the coupon holds them, even when another one is picked, so there is a way back", () => {
    for (const who of ["everyone", "conditions", "segment"] as const) {
      expect(radios(picker({ who, hasCustom: true }))).toEqual([
        "everyone",
        "conditions",
        "segment",
        "custom",
      ]);
    }
    expect(radios(picker({ who: "custom", hasCustom: true }))).toContain(
      "custom",
    );
  });

  test("a coupon that holds none does not offer it", () => {
    expect(radios(picker({ who: "everyone", hasCustom: false }))).not.toContain(
      "custom",
    );
  });

  test("the segment's help says, in plain words, what 'never booked' counts", () => {
    const html = picker({
      who: "segment",
      segments: { status: "ready", segments: [{ id: "s1", name: "VIP" }] },
    });
    expect(html).toContain(
      "«Nunca ha reservado» solo cuenta reservas confirmadas o completadas, no las pendientes de pago.",
    );
    expect(
      picker(
        {
          who: "segment",
          segments: { status: "ready", segments: [{ id: "s1", name: "VIP" }] },
        },
        "en",
      ),
    ).toContain("“Never booked” counts only confirmed or completed bookings");
  });

  test("the form hands the picker whether the coupon holds custom conditions", () => {
    const source = readFileSync(
      join(import.meta.dir, "coupon-form.tsx"),
      "utf8",
    );
    expect(source).toContain("hasCustom={state.customEligibility !== null}");
  });
});

// ── The scope: two selects ──────────────────────────────────────────────

const SERVICES = buildScopeOptions(
  [
    { id: "manual", title: "Manual Therapies", active: true },
    { id: "facial", title: "Therapeutic Facials", active: true },
  ],
  [
    {
      id: "AAAA",
      service_id: "manual",
      label: "Soma",
      duration_minutes: 60,
      price_eur: 80,
      price_center_eur: null,
      active: true,
      sort_order: 0,
    },
    {
      id: "BBBB",
      service_id: "facial",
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
  tierLabels: { cccc: "Withdrawn" },
};

const scopePicker = (
  extra: Partial<React.ComponentProps<typeof ScopePicker>> = {},
  locale: "es" | "en" = "es",
) =>
  render(
    <ScopePicker
      scope="some"
      serviceIds={[]}
      tierIds={[]}
      load={READY}
      disabled={false}
      onScope={() => {}}
      onToggleService={() => {}}
      onToggleTier={() => {}}
      onRemoveUnknown={() => {}}
      onRetry={() => {}}
      {...extra}
    />,
    locale,
  );

const tagOf = (html: string, id: string) =>
  html.match(new RegExp(`<[a-z]+[^>]*\\bid="${id}"[^>]*>`))?.[0] ?? "";

describe("the scope: two selects instead of a tree of boxes", () => {
  test("'only some' draws a select for whole services and a select for single treatments, each with its visible label bound to it", () => {
    const html = scopePicker();
    for (const [id, label, placeholder] of [
      ["coupon-scope-services", "Servicios completos", "Elige servicios…"],
      ["coupon-scope-tiers", "Tratamientos concretos", "Elige tratamientos…"],
    ] as const) {
      expect(html).toMatch(
        new RegExp(`<label for="${id}"[^>]*>${label}</label>`),
      );
      const tag = tagOf(html, id);
      expect(tag).toContain('role="combobox"');
      expect(tag).toContain('aria-haspopup="listbox"');
      // the visible label names it: no aria-label that would override it
      expect(tag).not.toContain("aria-label");
      expect(html).toContain(placeholder);
    }
    expect(html).toContain(
      "Los tratamientos de un servicio completo ya van incluidos.",
    );
  });

  test("the two radios stay radios, and they are the only inputs of the picker", () => {
    const html = scopePicker();
    expect(radios(html)).toEqual(["all", "some"]);
    expect(html).not.toContain('type="checkbox"');
    expect(html.match(/<input /g)).toHaveLength(2);
  });

  test("'everything' draws no select at all", () => {
    const html = scopePicker({ scope: "all" });
    expect(html).not.toContain("coupon-scope-services");
    expect(html).not.toContain("coupon-scope-tiers");
  });

  test("while the services load, a skeleton; when the read failed, a box with Retry; neither draws a select", () => {
    const loading = scopePicker({ load: { status: "loading" } });
    expect(loading).toContain('aria-label="Cargando los servicios"');
    expect(loading).not.toContain("combobox");
    const failed = scopePicker({ load: { status: "failed" } });
    expect(failed).toContain(
      "No se pudieron cargar los servicios y tratamientos.",
    );
    expect(failed).toContain(">Reintentar<");
    expect(failed).not.toContain("combobox");
  });

  test("what the coupon names and the read does not offer is listed with remove buttons, apart from the selects", () => {
    const html = scopePicker({
      serviceIds: ["gone"],
      tierIds: ["cccc", "dddd"],
    });
    expect(html).toContain("Ya no se ofrecen; puedes quitarlos");
    expect(html).toContain('aria-label="Quitar gone"');
    expect(html).toContain('aria-label="Quitar Withdrawn"');
    expect(html).toContain('aria-label="Quitar Tratamiento retirado"');
  });

  test("the error line is under the selects and the group says it is described by it", () => {
    const html = scopePicker({ error: "scopeEmpty" });
    expect(html).toContain('id="coupon-scope-error"');
    expect(html).toContain("Elige al menos un servicio o un tratamiento");
    expect(html).toContain('aria-describedby="coupon-scope-error"');
  });

  test("the chosen ones show on the triggers", () => {
    const html = scopePicker({ serviceIds: ["manual"], tierIds: ["bbbb"] });
    const trigger = (id: string) =>
      (
        html.match(new RegExp(`<button id="${id}"[^>]*>(.*?)</button>`))?.[1] ??
        ""
      )
        .replace(/<[^>]+>/g, "")
        .trim();
    expect(trigger("coupon-scope-services")).toBe("Manual Therapies");
    expect(trigger("coupon-scope-tiers")).toBe("Aurum");
  });

  test("in English", () => {
    const html = scopePicker({}, "en");
    expect(html).toContain(">Whole services</label>");
    expect(html).toContain(">Single treatments</label>");
    expect(html).toContain("Choose services…");
    expect(html).toContain("Choose treatments…");
  });
});

describe("the options the picker builds, as the select draws them", () => {
  const words = {
    serviceDesc: "Incluye todos sus tratamientos, ahora y en el futuro",
    tierOff: "Apagado",
    included: "Incluido",
    minutes: (count: number) => `${count} min`,
  };
  const drawn = (
    options: ReturnType<typeof tierOptions>,
    extra: Partial<Parameters<typeof MultiOptionSelect<string>>[0]> = {},
  ) =>
    render(
      <MultiOptionSelect
        value={[]}
        options={options}
        onChange={() => {}}
        defaultOpen
        {...extra}
      />,
    );

  test("each service is an option with its description; none is disabled", () => {
    const html = drawn(serviceOptions(SERVICES, words));
    expect(html.match(/role="option"/g)).toHaveLength(2);
    expect(html).toContain("Manual Therapies");
    expect(html).toContain(
      "Incluye todos sus tratamientos, ahora y en el futuro",
    );
    expect(html).not.toContain("aria-disabled");
  });

  test("a treatment names its service and length, and one that is off is marked 'Apagado'", () => {
    const html = drawn(tierOptions(SERVICES, [], words));
    expect(html).toContain("Manual Therapies · 60 min");
    expect(html).toContain("Apagado");
    expect(html).not.toContain("aria-disabled");
  });

  test("with a service picked, its treatments are disabled for the keyboard and the screen reader and say 'Incluido'; the others are not", () => {
    const html = drawn(tierOptions(SERVICES, ["manual"], words));
    const options = html
      .split("<li>")
      .filter((x) => x.includes('role="option"'));
    expect(options).toHaveLength(2);
    const [soma, aurum] = options;
    expect(soma).toContain("Soma");
    expect(soma).toContain('aria-disabled="true"');
    expect(soma).toContain("disabled");
    expect(soma).toContain("Incluido");
    expect(aurum).not.toContain("aria-disabled");
    expect(aurum).toContain("Apagado");
  });

  test("a long list of treatments gets a filter box with Spanish words", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({
      value: `t${i}`,
      label: `T${i}`,
    }));
    const html = drawn(many, {
      searchLabel: "Buscar",
      searchPlaceholder: "Buscar…",
      emptyText: "Sin resultados.",
    });
    expect(html).toContain('type="search"');
    expect(html).toContain('placeholder="Buscar…"');
    expect(html).not.toContain("Search");
  });

  test("the picker passes those words to its selects", () => {
    const source = readFileSync(
      join(import.meta.dir, "scope-picker.tsx"),
      "utf8",
    );
    expect(source).toContain('searchLabel: t("searchLabel")');
    expect(source).toContain('searchPlaceholder: t("searchPlaceholder")');
    expect(source).toContain('emptyText: t("noMatches")');
    expect((source.match(/\{\.\.\.filterWords\}/g) ?? []).length).toBe(2);
  });
});

describe("the conditions: one select", () => {
  const html = picker({ who: "conditions", newClients: true });

  test("labelled 'Condiciones', bound to its select, with the placeholder that asks for one or both", () => {
    expect(html).toMatch(
      /<label for="coupon-who-conditions"[^>]*>Condiciones<\/label>/,
    );
    const tag = tagOf(html, "coupon-who-conditions");
    expect(tag).toContain('role="combobox"');
    expect(tag).not.toContain("aria-label");
    expect(picker({ who: "conditions", newClients: false })).toContain(
      "Elige una o las dos condiciones",
    );
  });

  test("it shows what is chosen, and draws no box", () => {
    expect(html).toContain("Solo clientas nuevas");
    expect(html).not.toContain('type="checkbox"');
    expect(radios(html)).toEqual(["everyone", "conditions", "segment"]);
  });

  test("it is drawn only under 'conditions'", () => {
    expect(picker({ who: "everyone" })).not.toContain("coupon-who-conditions");
    expect(picker({ who: "segment" })).not.toContain("coupon-who-conditions");
  });

  test("in English", () => {
    const text = picker({ who: "conditions", newClients: false }, "en");
    expect(text).toContain(">Conditions</label>");
    expect(text).toContain("Choose one or both conditions");
  });

  test("the options carry the explanations the boxes had", () => {
    expect(es.coupons.whoPicker.newClientsHelp).toContain(
      "ninguna reserva confirmada ni completada",
    );
    const source = readFileSync(
      join(import.meta.dir, "who-picker.tsx"),
      "utf8",
    );
    expect(source).toContain('desc: t("newClientsHelp")');
    expect(source).toContain('desc: t("newsletterHelp")');
  });
});

describe("no box is left anywhere in the coupon screens; the radios stay", () => {
  const files = readdirSync(import.meta.dir).filter(
    (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f),
  );

  test("no source of the screens draws a checkbox", () => {
    expect(files.length).toBeGreaterThan(8);
    for (const file of files) {
      const source = readFileSync(join(import.meta.dir, file), "utf8");
      expect({ file, checkbox: /type=["']checkbox["']/.test(source) }).toEqual({
        file,
        checkbox: false,
      });
    }
  });

  test("and the radios are still there (they are single choices)", () => {
    const radio = files.filter((f) =>
      /type=["']radio["']/.test(readFileSync(join(import.meta.dir, f), "utf8")),
    );
    expect(radio).toEqual(
      expect.arrayContaining([
        "coupon-form.tsx",
        "scope-picker.tsx",
        "who-picker.tsx",
      ]),
    );
  });
});
