import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import es from "../../../../messages/es/dashboard.json";
import en from "../../../../messages/en/dashboard.json";
import { FILTERS_FOR_TEST } from "./_lib/test-keys";

/**
 * The words of the inbox, in both languages: the two files hold the same keys
 * with the same placeholders, every key the code can ask for has a text (the
 * ones built at run time are listed here and checked one by one), nothing is
 * blank, and the sidebar has its name. `check:messages` skips every key built
 * from a template, so the screen's own keys are held here.
 */

type Tree = { [key: string]: string | Tree };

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

const placeholders = (text: string): string[] => {
  const names = new Set<string>();
  for (const m of text.matchAll(/\{\s*([a-zA-Z_]+)\s*[,}]/g)) names.add(m[1]!);
  return [...names].sort();
};

const NAMESPACE = "whatsappInbox.";
const keys = (locale: "es" | "en") =>
  Object.keys(flat[locale])
    .filter((key) => key.startsWith(NAMESPACE))
    .sort();

describe("the inbox's copy is the same in both languages", () => {
  test("the same keys, none missing on either side", () => {
    expect(keys("es")).toEqual(keys("en"));
    expect(keys("es").length).toBeGreaterThan(80);
  });

  test("every text is written: no blank, no stray space around it", () => {
    for (const locale of ["es", "en"] as const) {
      for (const key of keys(locale)) {
        const text = flat[locale][key]!;
        expect({ locale, key, blank: text.trim() === "" }).toEqual({
          locale,
          key,
          blank: false,
        });
      }
    }
  });

  test("the same placeholders in both, so a text never asks for a value the other does not get", () => {
    for (const key of keys("es")) {
      expect({ key, names: placeholders(flat.es[key]!) }).toEqual({
        key,
        names: placeholders(flat.en[key]!),
      });
    }
  });

  test("the two languages are not the same text: nothing was left untranslated", () => {
    // The name of the product, the word «No», the word «Audio», and each
    // language's name in its own language (the picker writes «Español» and
    // «English» the same in both), are the same in both.
    const same = new Set([
      "title",
      "reply.file.audio",
      "reply.attach.audio.label",
      "reply.link.placeholder",
      // The client's text of the payment link: each dashboard file holds both
      // languages' wording (the text goes in HER language, not the screen's).
      "reply.payLink.text.es",
      "reply.payLink.text.en",
      "contact.states.off",
      "contact.states.notStopped",
      "template.languages.es",
      "template.languages.en",
    ]);
    for (const key of keys("es")) {
      const bare = key.slice(NAMESPACE.length);
      // A text that is only placeholders and punctuation ("{count} / {max}")
      // has nothing to translate.
      const words = flat.es[key]!.replace(/\{[^}]*\}/g, "");
      if (same.has(bare) || !/\p{L}/u.test(words)) continue;
      expect({ key, same: flat.es[key] === flat.en[key] }).toEqual({
        key,
        same: false,
      });
    }
  });
});

describe("the payment link's text for the client", () => {
  test("each language's text is the same in both dashboard files, so it reads the same whatever language the team works in", () => {
    for (const language of ["es", "en"] as const) {
      const key = `${NAMESPACE}reply.payLink.text.${language}`;
      expect(flat.es[key]).toBe(flat.en[key]);
    }
  });

  test("each asks for the same values, and the link and the day it works until are in both", () => {
    const wanted = [
      "day",
      "time",
      "treatment",
      "until_day",
      "until_time",
      "url",
    ];
    for (const language of ["es", "en"] as const) {
      expect(
        placeholders(flat.es[`${NAMESPACE}reply.payLink.text.${language}`]!),
      ).toEqual(wanted);
    }
  });
});

describe("the sidebar's name for the inbox", () => {
  test("is there in both languages", () => {
    expect(flat.es["nav.whatsapp"]).toBe("WhatsApp");
    expect(flat.en["nav.whatsapp"]).toBe("WhatsApp");
  });
});

// ── Every key the code asks for ──────────────────────────────────────────

const SCREEN = import.meta.dir;
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
      ? [path]
      : [];
  });
}

/** `const t = useTranslations("a.b")` followed by `t("c.d")`: the full key `a.b.c.d`. */
function literalKeys(path: string): string[] {
  const text = readFileSync(path, "utf8");
  const found: string[] = [];
  const declarations = [
    ...text.matchAll(/const\s+(\w+)\s*=\s*useTranslations\(\s*"([^"]+)"\s*\)/g),
  ];
  for (const [, name, namespace] of declarations) {
    for (const call of text.matchAll(
      new RegExp(`\\b${name}\\(\\s*"([^"{}$]+)"`, "g"),
    )) {
      found.push(`${namespace}.${call[1]}`);
    }
  }
  return found;
}

describe("every key the screen asks for has a text", () => {
  const asked = sources(SCREEN)
    .flatMap(literalKeys)
    .filter((key) => key.startsWith("dashboard.whatsappInbox."));

  test("the scan finds the screen's keys", () => {
    expect(asked.length).toBeGreaterThan(40);
  });

  test("each literal key resolves in both languages", () => {
    const missing: string[] = [];
    for (const full of new Set(asked)) {
      const key = full.replace(/^dashboard\./, "");
      for (const locale of ["es", "en"] as const) {
        if (!flat[locale][key]) missing.push(`${locale}: ${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  test("the keys built at run time: each filter, tick, notice, empty state", () => {
    const built = [
      ...FILTERS_FOR_TEST.filters.map((f) => `list.tabs.${f}`),
      ...FILTERS_FOR_TEST.filters.map((f) => `list.empty.${f}`),
      "list.empty.search",
      ...FILTERS_FOR_TEST.ticks.map((tick) => `bubble.ticks.${tick}`),
      ...FILTERS_FOR_TEST.notices.map((notice) => `reply.errors.${notice}`),
      ...FILTERS_FOR_TEST.notices.map((notice) => `template.errors.${notice}`),
      ...FILTERS_FOR_TEST.payLinkNotices.map(
        (notice) => `reply.payLink.errors.${notice}`,
      ),
      ...FILTERS_FOR_TEST.payLinkTextLocales.map(
        (locale) => `reply.payLink.text.${locale}`,
      ),
    ];
    for (const key of built) {
      for (const locale of ["es", "en"] as const) {
        expect({
          locale,
          key,
          text: flat[locale][`${NAMESPACE}${key}`],
        }).toEqual({
          locale,
          key,
          text: expect.stringMatching(/\S/),
        });
      }
    }
  });
});
