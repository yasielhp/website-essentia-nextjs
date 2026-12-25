import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { MultiOptionSelect } from "@/components/ui/multi-option-select";
import { buildScopeOptions } from "@/lib/coupons/scope-options";
import {
  serviceOptions,
  tierOptions,
  whoChoices,
} from "@/lib/coupons/select-options";
import { SEGMENTS_PATH } from "@/lib/coupons/routes";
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

/** The text on a select's trigger, whether chosen or a placeholder. */
const triggerText = (html: string, id: string) =>
  (html.match(new RegExp(`<button id="${id}"[^>]*>(.*?)</button>`))?.[1] ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

describe("who can use a coupon is a select, with a visible label bound to it", () => {
  test("labelled in view with the legend's words, bound by for/id, with no aria-label that would override it", () => {
    const html = picker();
    expect(html).toMatch(
      /<label for="coupon-who"[^>]*>Quién puede usar el cupón<\/label>/,
    );
    const tag = tagOf(html, "coupon-who");
    expect(tag).toContain('role="combobox"');
    expect(tag).not.toContain("aria-label");
    expect(picker({}, "en")).toMatch(
      /<label for="coupon-who"[^>]*>Who can use the coupon<\/label>/,
    );
  });

  test("it shows what is chosen, with its label", () => {
    expect(chosenLabel(picker({ who: "everyone" }), "coupon-who")).toBe(
      "Todo el mundo",
    );
    expect(chosenLabel(picker({ who: "conditions" }), "coupon-who")).toBe(
      "Clientas que cumplan condiciones",
    );
    expect(chosenLabel(picker({ who: "segment" }), "coupon-who")).toBe(
      "Un segmento guardado de Campañas",
    );
    expect(
      chosenLabel(picker({ who: "custom", hasCustom: true }), "coupon-who"),
    ).toBe("Condiciones personalizadas");
  });

  test("an unreadable value chooses nothing: the select shows its placeholder, and the red alert stays", () => {
    const html = picker({ who: "unreadable" });
    expect(chosenLabel(html, "coupon-who")).toBeNull();
    expect(triggerText(html, "coupon-who")).toBe("Elige quién puede usarlo");
    expect(html).toContain('role="alert"');
    expect(html).toContain(
      "no se pueden leer, así que ahora no lo puede usar nadie",
    );
    // and a readable one has no such alert
    expect(picker({ who: "everyone" })).not.toContain("no lo puede usar nadie");
  });

  test("every choice carries its own explanation as the description, and the choice is made by activating an option (the arrows only move)", () => {
    const source = readFileSync(
      join(import.meta.dir, "who-picker.tsx"),
      "utf8",
    );
    expect(source).toContain("label: t(`choice.${choice}`)");
    expect(source).toContain("desc: t(`choiceHelp.${choice}`)");
    expect(source).toContain("commitOnArrows={false}");
    expect(source).toContain(
      "onChange={(choice) => onWho(choice as WhoOption)}",
    );
  });

  test("a refusal marks the select it is about, and only that one", () => {
    const segs = {
      status: "ready" as const,
      segments: [{ id: "s1", name: "VIP" }],
    };
    // 'who' errors: the main choice
    const main = picker({ error: "whoUnreadable", who: "unreadable" });
    expect(tagOf(main, "coupon-who")).toContain('aria-invalid="true"');
    expect(tagOf(main, "coupon-who")).toContain(
      'aria-describedby="coupon-who-error"',
    );
    expect(main).toContain('id="coupon-who-error"');
    // nothing ticked under 'conditions': the conditions select, not the main one
    const conditions = picker({ error: "conditionsEmpty", who: "conditions" });
    expect(tagOf(conditions, "coupon-who-conditions")).toContain(
      'aria-invalid="true"',
    );
    expect(tagOf(conditions, "coupon-who-conditions")).toContain(
      'aria-describedby="coupon-who-error"',
    );
    expect(tagOf(conditions, "coupon-who")).not.toContain("aria-invalid");
    // a segment missing or gone: the segment select
    for (const error of ["segmentRequired", "unknownSegment"] as const) {
      const segment = picker({ error, who: "segment", segments: segs });
      expect(tagOf(segment, "coupon-segment")).toContain('aria-invalid="true"');
      expect(tagOf(segment, "coupon-segment")).toContain(
        'aria-describedby="coupon-who-error"',
      );
      expect(tagOf(segment, "coupon-who")).not.toContain("aria-invalid");
    }
    // and with no error, none of them
    const clean = picker({ who: "conditions" });
    expect(tagOf(clean, "coupon-who")).not.toContain("aria-invalid");
    expect(tagOf(clean, "coupon-who-conditions")).not.toContain(
      "aria-describedby",
    );
  });

  test("with no segments yet, it says where to make them and links there", () => {
    const html = picker({
      who: "segment",
      segments: { status: "ready", segments: [] },
    });
    expect(html).toContain("Todavía no hay segmentos. Puedes crearlos en ");
    expect(html).toMatch(
      /<a [^>]*href="\/dashboard\/campaigns\/segments"[^>]*>Campañas › Segmentos<\/a>\./,
    );
    const english = picker(
      { who: "segment", segments: { status: "ready", segments: [] } },
      "en",
    );
    expect(english).toMatch(
      /There are no segments yet\. You can create them in <a [^>]*href="\/dashboard\/campaigns\/segments"[^>]*>Campaigns › Segments<\/a>\./,
    );
    // the segment's page really is where the link goes
    expect(SEGMENTS_PATH).toBe("/dashboard/campaigns/segments");
  });

  test("the filter box of the segment select speaks the dashboard's language", () => {
    const source = readFileSync(
      join(import.meta.dir, "who-picker.tsx"),
      "utf8",
    );
    expect(source).toContain('searchLabel: t("searchLabel")');
    expect(source).toContain('emptyText: t("noMatches")');
    expect(source.match(/\{\.\.\.filterWords\}/g)).toHaveLength(3);
  });

  test("the conditions or the segment are drawn under the choice, and nothing else is", () => {
    const html = (who: "everyone" | "conditions" | "segment") =>
      picker({
        who,
        segments: { status: "ready", segments: [{ id: "s1", name: "VIP" }] },
      });
    expect(html("everyone")).not.toContain("coupon-who-conditions");
    expect(html("everyone")).not.toContain("coupon-segment");
    expect(html("conditions")).toContain("coupon-who-conditions");
    expect(html("conditions")).not.toContain("coupon-segment");
    expect(html("segment")).toContain("coupon-segment");
    expect(html("segment")).not.toContain("coupon-who-conditions");
  });

  test("the segment select has a visible label too", () => {
    const html = picker({
      who: "segment",
      segments: { status: "ready", segments: [{ id: "s1", name: "VIP" }] },
    });
    expect(html).toMatch(/<label for="coupon-segment"[^>]*>Segmento<\/label>/);
    expect(tagOf(html, "coupon-segment")).not.toContain("aria-label");
  });
});

describe("the choices of who can use a coupon", () => {
  test("everyone, conditions and a segment are always offered", () => {
    expect(whoChoices(false, "everyone")).toEqual([
      "everyone",
      "conditions",
      "segment",
    ]);
  });

  test("custom conditions stay a choice for as long as the coupon holds them, even when another one is picked, so there is a way back", () => {
    for (const who of ["everyone", "conditions", "segment"] as const) {
      expect(whoChoices(true, who)).toEqual([
        "everyone",
        "conditions",
        "segment",
        "custom",
      ]);
    }
    expect(whoChoices(true, "custom")).toContain("custom");
  });

  test("a coupon that holds none does not offer it", () => {
    expect(whoChoices(false, "everyone")).not.toContain("custom");
    expect(whoChoices(false, "unreadable")).not.toContain("custom");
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
  serviceTitles: { manual: "Manual Therapies", old: "Old Service" },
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

  test("'applies to' is a select with a visible label, the two choices each with its explanation, and the arrows do not choose", () => {
    const html = scopePicker({ scope: "all" });
    expect(html).toMatch(
      /<label for="coupon-scope"[^>]*>A qué se aplica el cupón<\/label>/,
    );
    const tag = tagOf(html, "coupon-scope");
    expect(tag).toContain('role="combobox"');
    expect(tag).not.toContain("aria-label");
    expect(chosenLabel(html, "coupon-scope")).toBe("Todo");
    expect(chosenLabel(scopePicker({ scope: "some" }), "coupon-scope")).toBe(
      "Solo algunos servicios o tratamientos",
    );
    const source = readFileSync(
      join(import.meta.dir, "scope-picker.tsx"),
      "utf8",
    );
    expect(source).toContain("label: t(`choice.${choice}`)");
    expect(source).toContain("desc: t(`choiceHelp.${choice}`)");
    expect(source).toContain("onChange={onScope}");
    expect(source).toContain("commitOnArrows={false}");
    expect(scopePicker({ scope: "all" }, "en")).toMatch(
      /<label for="coupon-scope"[^>]*>What the coupon applies to<\/label>/,
    );
  });

  test("no radio and no box: every input of the picker is a select's", () => {
    const html = scopePicker();
    expect(html).not.toContain('type="radio"');
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain("<input");
  });

  test("a refusal is announced on the first select, described by the error line", () => {
    const tag = tagOf(scopePicker({ error: "scopeEmpty" }), "coupon-scope");
    expect(tag).toContain('aria-invalid="true"');
    expect(tag).toContain('aria-describedby="coupon-scope-error"');
  });

  test("'everything' draws no select at all", () => {
    const html = scopePicker({ scope: "all" });
    expect(html).not.toContain("coupon-scope-services");
    expect(html).not.toContain("coupon-scope-tiers");
  });

  test("while the services load, a skeleton; when the read failed, a box with Retry; neither draws the two selects of services and treatments", () => {
    const loading = scopePicker({ load: { status: "loading" } });
    expect(loading).toContain('aria-label="Cargando los servicios"');
    expect(loading).not.toContain("coupon-scope-services");
    expect(loading).not.toContain("coupon-scope-tiers");
    const failed = scopePicker({ load: { status: "failed" } });
    expect(failed).toContain(
      "No se pudieron cargar los servicios y tratamientos.",
    );
    expect(failed).toContain(">Reintentar<");
    expect(failed).not.toContain("coupon-scope-services");
    expect(failed).not.toContain("coupon-scope-tiers");
  });

  test("what the coupon names and the read does not offer is listed with remove buttons, apart from the selects", () => {
    const html = scopePicker({
      serviceIds: ["gone"],
      tierIds: ["cccc", "dddd"],
    });
    expect(html).toContain("Ya no se ofrecen; puedes quitarlos");
    // `gone` is in no list: "withdrawn", never its id
    expect(html).toContain("Servicio retirado");
    expect(html).toContain('aria-label="Quitar Servicio retirado"');
    expect(html).not.toContain(">gone<");
    expect(html).toContain('aria-label="Quitar Withdrawn"');
    expect(html).toContain('aria-label="Quitar Tratamiento retirado"');
    // a service the read knows by its title is named by it
    const known = scopePicker({ serviceIds: ["old"] });
    expect(known).toContain("Servicio Old Service");
    expect(known).toContain('aria-label="Quitar Old Service"');
  });

  test("the error line is under the selects", () => {
    const html = scopePicker({ error: "scopeEmpty" });
    expect(html).toContain('id="coupon-scope-error"');
    expect(html).toContain("Elige al menos un servicio o un tratamiento");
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
    tierOff: "Inactivo",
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

  test("a treatment names its service and length, and one that is off is marked 'Inactivo'", () => {
    const html = drawn(tierOptions(SERVICES, [], words));
    expect(html).toContain("Manual Therapies · 60 min");
    expect(html).toContain("Inactivo");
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
    expect(aurum).toContain("Inactivo");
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
    expect((source.match(/\{\.\.\.filterWords\}/g) ?? []).length).toBe(3);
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

  test("it shows what is chosen, and draws no box and no radio", () => {
    expect(html).toContain("Solo clientas nuevas");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain('type="radio"');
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

describe("no radio and no box is left anywhere in the coupon screens", () => {
  const files = readdirSync(import.meta.dir).filter(
    (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f),
  );

  test("no source of the screens draws a checkbox or a radio", () => {
    expect(files.length).toBeGreaterThan(8);
    for (const file of files) {
      const source = readFileSync(join(import.meta.dir, file), "utf8");
      expect({
        file,
        checkbox: /type=["']checkbox["']/.test(source),
        radio: /type=["']radio["']/.test(source),
      }).toEqual({ file, checkbox: false, radio: false });
    }
  });

  test('no radio group is left either: no `role="radio"`, no `name="coupon-…"` group, no `<legend>`', () => {
    for (const file of files) {
      const source = readFileSync(join(import.meta.dir, file), "utf8");
      expect({ file, radiogroup: /role=["']radio/.test(source) }).toEqual({
        file,
        radiogroup: false,
      });
      expect({ file, legend: source.includes("<legend") }).toEqual({
        file,
        legend: false,
      });
    }
  });

  test("the single choices are OptionSelects: the discount type, applies to, who", () => {
    for (const [file, id] of [
      ["coupon-form.tsx", "coupon-discount-type"],
      ["scope-picker.tsx", "coupon-scope"],
      ["who-picker.tsx", "coupon-who"],
    ] as const) {
      const source = readFileSync(join(import.meta.dir, file), "utf8");
      expect(source).toContain("<OptionSelect");
      expect(source).toContain(`id="${id}"`);
      expect(source).toContain(`htmlFor="${id}"`);
    }
  });
});

describe("where each select of the form opens its list", () => {
  const read = (file: string) =>
    readFileSync(join(import.meta.dir, file), "utf8");
  const count = (source: string, needle: string) =>
    source.split(needle).length - 1;

  test("the three of 'who can use it' open where there is room: with the steps folded the page is short", () => {
    const who = read("who-picker.tsx");
    expect(count(who, 'placement="auto"')).toBe(3);
    // the main choice, the conditions and the segment
    expect(count(who, "<OptionSelect")).toBe(2);
    expect(count(who, "<MultiOptionSelect")).toBe(1);
    expect(count(who, 'placement="top"')).toBe(0);
  });

  test("every other select of the form (discount type, applies to, services, treatments) opens where there is room", () => {
    const scope = read("scope-picker.tsx");
    expect(count(scope, 'placement="auto"')).toBe(3);
    expect(
      count(scope, "<OptionSelect") + count(scope, "<MultiOptionSelect"),
    ).toBe(3);
    expect(count(read("coupon-form.tsx"), 'placement="auto"')).toBe(1);
    expect(count(read("coupon-form.tsx"), "<OptionSelect")).toBe(1);
    expect(count(scope, 'placement="top"')).toBe(0);
  });

  test("no select of the form is left on the default placement", () => {
    let selects = 0;
    let placed = 0;
    for (const file of [
      "who-picker.tsx",
      "scope-picker.tsx",
      "coupon-form.tsx",
    ]) {
      const source = read(file);
      selects +=
        count(source, "<OptionSelect") + count(source, "<MultiOptionSelect");
      placed += count(source, "placement=");
    }
    expect(selects).toBe(7);
    expect(placed).toBe(7);
  });
});
