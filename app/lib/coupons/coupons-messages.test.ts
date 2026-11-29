import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import es from "../../../messages/es/dashboard.json";
import en from "../../../messages/en/dashboard.json";
import { ERROR_KEYS } from "./form-submit";
import { VALIDATION_KEYS } from "./form-state";

/**
 * The words of the coupon screens, in both languages: the two files hold the
 * same keys with the same placeholders, every key the code can ask for has a
 * text, and nothing is left blank. `check:messages` (the Python script) skips
 * a file that has no plain `function` and every key built from a template, so
 * the screens' own keys are held here, including the ones the code builds.
 */

const ROOT = join(import.meta.dir, "..", "..", "..");
const SCREENS = join(ROOT, "app/(dashboard)/dashboard/coupons/_components");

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

describe("the coupon copy is the same in both languages", () => {
  const keys = (locale: "es" | "en") =>
    Object.keys(flat[locale])
      .filter((key) => key.startsWith("coupons."))
      .sort();

  test("the same keys, none missing on either side", () => {
    expect(keys("es")).toEqual(keys("en"));
    expect(keys("es").length).toBeGreaterThan(150);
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

  test("the sidebar, the crumbs and the title are named in both", () => {
    for (const locale of ["es", "en"] as const) {
      const f = flat[locale];
      for (const key of [
        "nav.coupons",
        "breadcrumbs.sections.coupons",
        "breadcrumbs.leaves.newCoupon",
        "coupons.title",
        "coupons.new",
        "coupons.tooLarge",
        "coupons.detail.tooLarge",
        "coupons.uses.tooLarge",
      ]) {
        expect(f[key]?.trim()).toBeTruthy();
      }
    }
  });

  test("Spanish says the words of the owner", () => {
    const f = flat.es;
    expect(f["nav.coupons"]).toBe("Cupones");
    expect(f["coupons.new"]).toBe("Nuevo cupón");
    expect(f["coupons.table.code"]).toBe("Código");
    expect(f["coupons.table.discount"]).toBe("Descuento");
    expect(f["coupons.table.appliesTo"]).toBe("Se aplica a");
    expect(f["coupons.table.who"]).toBe("Quién puede usarlo");
    expect(f["coupons.table.uses"]).toBe("Usos");
    expect(f["coupons.table.validity"]).toBe("Vigencia");
    expect(f["coupons.whoPicker.newClients"]).toBe("Solo clientas nuevas");
    expect(f["coupons.whoPicker.newsletter"]).toBe("Suscritas a la newsletter");
  });
});

describe("every key the code builds has a text", () => {
  const sections: [string, readonly string[]][] = [
    ["coupons.errors", ERROR_KEYS],
    ["coupons.validation", VALIDATION_KEYS],
    [
      "coupons.eligibility",
      [
        "everyone",
        "new",
        "newsletter",
        "new_newsletter",
        "custom",
        "segment",
        "unreadable",
      ],
    ],
    ["coupons.scope.choice", ["all", "some"]],
    ["coupons.scope.choiceHelp", ["all", "some"]],
    [
      "coupons.whoPicker.choice",
      ["everyone", "conditions", "segment", "custom"],
    ],
    [
      "coupons.whoPicker.choiceHelp",
      ["everyone", "conditions", "segment", "custom"],
    ],
    ["coupons.discount.type", ["percent", "fixed"]],
    ["coupons.uses.totals", ["live", "discount", "income"]],
    ["coupons.uses.statuses", ["completed", "paid"]],
    [
      "coupons.uses.columns",
      ["date", "client", "discount", "final", "status", "booking"],
    ],
    [
      "coupons.table",
      [
        "state",
        "code",
        "name",
        "discount",
        "appliesTo",
        "who",
        "uses",
        "validity",
      ],
    ],
  ];

  for (const [prefix, names] of sections) {
    test(prefix, () => {
      for (const locale of ["es", "en"] as const) {
        for (const name of names) {
          expect(flat[locale][`${prefix}.${name}`]?.trim()).toBeTruthy();
        }
      }
    });
  }

  test("every phrase of the summary the code can say", () => {
    const source = readFileSync(
      join(ROOT, "app/lib/coupons/form-summary.ts"),
      "utf8",
    );
    const said = [...source.matchAll(/\bsay\(\s*"([a-zA-Z]+)"/g)].map(
      (m) => m[1]!,
    );
    expect(said.length).toBeGreaterThan(15);
    for (const locale of ["es", "en"] as const) {
      for (const key of said) {
        expect(flat[locale][`coupons.summary.${key}`]?.trim()).toBeTruthy();
      }
    }
  });
});

/**
 * The literal keys the screens ask for: each `const t = useTranslations("ns")`
 * is read inside the function it is declared in (a file holds several, each
 * with its own namespace), and each `t("key")` in it must resolve.
 */
function literalKeys(source: string): { path: string; where: string }[] {
  const out: { path: string; where: string }[] = [];
  const starts = [
    ...source.matchAll(
      /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s/gm,
    ),
  ].map((m) => m.index!);
  const bounds = starts.map((from, i) => [
    from,
    starts[i + 1] ?? source.length,
  ]);
  for (const [from, to] of bounds) {
    const block = source.slice(from!, to);
    const names = new Map<string, string>();
    for (const m of block.matchAll(
      /const\s+(\w+)\s*=\s*useTranslations\(\s*"([^"]+)"\s*\)/g,
    )) {
      names.set(m[1]!, m[2]!);
    }
    for (const [name, ns] of names) {
      for (const m of block.matchAll(
        new RegExp(`\\b${name}\\(\\s*"([^"{}$]+)"`, "g"),
      )) {
        out.push({
          path: `${ns.replace(/^dashboard\./, "")}.${m[1]}`,
          where: block.slice(0, 40).split("\n")[0]!,
        });
      }
    }
  }
  return out;
}

describe("every literal key of the screens resolves", () => {
  const files = readdirSync(SCREENS).filter((f) => /\.tsx?$/.test(f));

  test("the screens are all read, and the reading finds keys in them (a scan that finds nothing proves nothing)", () => {
    expect(files).toContain("coupon-form.tsx");
    expect(files).toContain("coupon-table.tsx");
    expect(files).toContain("who-picker.tsx");
    const count = (file: string) =>
      literalKeys(readFileSync(join(SCREENS, file), "utf8")).length;
    expect(count("coupon-form.tsx")).toBeGreaterThan(25);
    expect(count("coupon-table.tsx")).toBeGreaterThan(15);
    expect(count("scope-picker.tsx")).toBeGreaterThan(10);
    expect(count("who-picker.tsx")).toBeGreaterThan(10);
    expect(count("coupon-uses.tsx")).toBeGreaterThan(8);
  });

  for (const file of files) {
    test(file, () => {
      const keys = literalKeys(readFileSync(join(SCREENS, file), "utf8"));
      for (const { path, where } of keys) {
        for (const locale of ["es", "en"] as const) {
          // A plural or a select message is one key; a prefix such as
          // `errors.` built from a template is not literal and is skipped.
          expect({
            locale,
            file,
            path,
            where,
            found: path in flat[locale],
          }).toEqual({
            locale,
            file,
            path,
            where,
            found: true,
          });
        }
      }
    });
  }
});

describe("the picker copy is all read, and nothing is left from the boxes", () => {
  const sources = readdirSync(SCREENS)
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .map((f) => readFileSync(join(SCREENS, f), "utf8"))
    .join("\n");

  /** Whether the screens ask for `rest` of a group: as a literal, or built from its prefix. */
  const read = (rest: string) => {
    if (sources.includes(`"${rest}"`)) return true;
    const dot = rest.lastIndexOf(".");
    return dot > 0 && sources.includes(`${rest.slice(0, dot)}.\${`);
  };

  for (const group of ["coupons.scope.", "coupons.whoPicker."]) {
    test(`every key of ${group}* is read by a screen`, () => {
      const unread = Object.keys(flat.es)
        .filter((key) => key.startsWith(group))
        .map((key) => key.slice(group.length))
        .filter((rest) => !read(rest));
      expect(unread).toEqual([]);
    });
  }

  test("the words of the old tree of boxes and of the radio groups are gone, in both languages", () => {
    for (const locale of ["es", "en"] as const) {
      expect(flat[locale]["coupons.scope.wholeService"]).toBeUndefined();
      // the legends that were only read by a screen reader are now the visible labels
      for (const key of [
        "coupons.discount.typeLegend",
        "coupons.scope.legend",
        "coupons.whoPicker.legend",
        "coupons.limits.datesHelp",
      ]) {
        expect(flat[locale][key]).toBeUndefined();
      }
    }
  });

  test("the labels of the three single-choice selects and the placeholder of 'who' exist, in Spanish first-class", () => {
    expect(flat.es["coupons.discount.typeLabel"]).toBe("Tipo de descuento");
    expect(flat.es["coupons.scope.label"]).toBe("A qué se aplica el cupón");
    expect(flat.es["coupons.whoPicker.label"]).toBe(
      "Quién puede usar el cupón",
    );
    expect(flat.es["coupons.whoPicker.placeholder"]).toBe(
      "Elige quién puede usarlo",
    );
    expect(flat.en["coupons.discount.typeLabel"]).toBe("Type of discount");
    expect(flat.en["coupons.scope.label"]).toBe("What the coupon applies to");
    expect(flat.en["coupons.whoPicker.label"]).toBe("Who can use the coupon");
    expect(flat.en["coupons.whoPicker.placeholder"]).toBe(
      "Choose who can use it",
    );
  });

  test("the words of the two selects exist in both languages, in Spanish first-class", () => {
    const keys = [
      "coupons.scope.servicesLabel",
      "coupons.scope.servicesPlaceholder",
      "coupons.scope.tiersLabel",
      "coupons.scope.tiersPlaceholder",
      "coupons.scope.serviceDesc",
      "coupons.scope.tiersHelp",
      "coupons.scope.searchLabel",
      "coupons.scope.searchPlaceholder",
      "coupons.scope.noMatches",
      "coupons.whoPicker.conditionsLabel",
      "coupons.whoPicker.conditionsPlaceholder",
    ];
    for (const key of keys) {
      expect(flat.es[key]?.trim()).toBeTruthy();
      expect(flat.en[key]?.trim()).toBeTruthy();
    }
    expect(flat.es["coupons.scope.servicesLabel"]).toBe("Servicios completos");
    expect(flat.es["coupons.scope.tiersLabel"]).toBe("Tratamientos concretos");
    expect(flat.es["coupons.scope.servicesPlaceholder"]).toBe(
      "Elige servicios…",
    );
    expect(flat.es["coupons.scope.tiersPlaceholder"]).toBe(
      "Elige tratamientos…",
    );
    expect(flat.es["coupons.scope.serviceDesc"]).toBe(
      "Incluye todos sus tratamientos, ahora y en el futuro",
    );
    expect(flat.es["coupons.scope.tierOff"]).toBe("Inactivo");
    expect(flat.es["coupons.scope.included"]).toBe("Incluido");
    expect(flat.es["coupons.whoPicker.conditionsLabel"]).toBe("Condiciones");
    expect(flat.es["coupons.whoPicker.conditionsPlaceholder"]).toBe(
      "Elige una o las dos condiciones",
    );
  });

  test("no copy still talks about ticking boxes", () => {
    for (const locale of ["es", "en"] as const) {
      for (const [key, text] of Object.entries(flat[locale])) {
        if (!key.startsWith("coupons.")) continue;
        expect({
          key,
          ticks: /marca(r|s)? (al menos|los|un)|\btick/i.test(text),
        }).toEqual({ key, ticks: false });
      }
    }
  });
});
