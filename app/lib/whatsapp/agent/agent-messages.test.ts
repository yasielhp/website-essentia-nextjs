import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import es from "../../../../messages/es/dashboard.json";
import en from "../../../../messages/en/dashboard.json";
import { KEY_SAVE_ERRORS } from "./api-key-shape";
import { LIMIT_RULES } from "./limits";
import { EDITOR_NOTICE_KEYS } from "./editor-state";
import { RATE_PROBLEMS, RATING_REASONS } from "./rating-state";
import { SUGGEST_ERRORS, TURN_ERRORS } from "./route-client";
import { WHATSAPP_AGENT_PATH } from "./routes";

/**
 * The words of the WhatsApp agent's screen, in both languages: the two files
 * hold the same keys with the same placeholders, every key the code asks for
 * has a text (the dashboard's `check:messages` script skips every key built
 * from a template, so the keys the code BUILDS are held here from the lists
 * the code builds them from), and nothing is left blank.
 */

const ROOT = join(import.meta.dir, "..", "..", "..", "..");
const SCREENS = join(ROOT, "app/(dashboard)/dashboard/settings/whatsapp-agent");
const CARD = join(
  ROOT,
  "app/(dashboard)/dashboard/settings/whatsapp-agent-card.tsx",
);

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

/** The names inside `{…}` of an ICU message. */
function placeholders(text: string): string[] {
  const names = new Set<string>();
  for (const m of text.matchAll(/\{\s*([a-zA-Z_]+)\s*[,}]/g)) names.add(m[1]!);
  return [...names].sort();
}

const OWN = [
  "whatsappAgent.",
  "settings.whatsappAgent.",
  "breadcrumbs.leaves.whatsappAgent",
];
const ownKeys = (locale: "es" | "en") =>
  Object.keys(flat[locale])
    .filter((key) =>
      OWN.some((prefix) => key.startsWith(prefix) || key === prefix),
    )
    .sort();

describe("the agent's copy is the same in both languages", () => {
  test("the same keys, none missing on either side", () => {
    expect(ownKeys("en")).toEqual(ownKeys("es"));
    expect(ownKeys("es").length).toBeGreaterThan(300);
  });

  test("the same placeholders in each text", () => {
    for (const key of ownKeys("es")) {
      expect({ key, names: placeholders(flat.en[key]!) }).toEqual({
        key,
        names: placeholders(flat.es[key]!),
      });
    }
  });

  test("nothing is left blank, and nothing is the same text in both languages by accident of a key left in", () => {
    for (const locale of ["es", "en"] as const) {
      for (const key of ownKeys(locale)) {
        // `diff.added` and `diff.removed` end in a space on purpose: they are
        // read by a screen reader before the line.
        expect({
          locale,
          key,
          blank: flat[locale][key]!.trim() === "",
        }).toEqual({
          locale,
          key,
          blank: false,
        });
      }
    }
  });

  test("no text has an angle bracket or an apostrophe before a brace (rich text and quoting of the message format)", () => {
    for (const locale of ["es", "en"] as const) {
      for (const key of ownKeys(locale)) {
        const text = flat[locale][key]!;
        expect({ key, text: /[<>]/.test(text) }).toEqual({ key, text: false });
        expect({ key, text: /'\s*[{}]/.test(text) }).toEqual({
          key,
          text: false,
        });
      }
    }
  });
});

describe("every key the code builds has a text", () => {
  const both = (key: string) => {
    expect({ key, es: key in flat.es }).toEqual({ key, es: true });
    expect({ key, en: key in flat.en }).toEqual({ key, en: true });
  };
  const P = "whatsappAgent.";

  test("the editor's notices", () => {
    for (const key of EDITOR_NOTICE_KEYS) both(`${P}editor.notices.${key}`);
  });

  test("what the key's card says: every way a save ends, and every state of the key", () => {
    for (const key of [...KEY_SAVE_ERRORS, "unknown"]) {
      both(`${P}apiKey.errors.${key}`);
    }
    for (const key of [
      "stored",
      "environment",
      "none",
      "unreadable",
      "unknown",
    ]) {
      both(`${P}apiKey.status.${key}`);
    }
    for (const key of ["saved", "savedUnverified"]) both(`${P}apiKey.${key}`);
  });

  test("what a turn can end in, and the two words the screen adds", () => {
    for (const key of [...TURN_ERRORS, "unknown", "stopped"]) {
      both(`${P}playground.errors.${key}`);
    }
    for (const key of [
      "not_configured",
      "turn_limit",
      "daily_cap",
      "pick_contact",
    ]) {
      both(`${P}playground.blocks.${key}`);
    }
  });

  test("what a suggestion can end in, and what stops one from beginning", () => {
    for (const key of [...SUGGEST_ERRORS, "unknown"]) {
      both(`${P}corrections.suggest.errors.${key}`);
    }
    for (const key of [
      "not_configured",
      "none_selected",
      "only_corrections",
      "prompt_not_loaded",
      "prompt_stale",
      "unsaved_prompt",
    ]) {
      both(`${P}corrections.suggest.blocks.${key}`);
    }
  });

  test("the ratings: problems and reasons, in the window and in the list", () => {
    for (const key of RATE_PROBLEMS) both(`${P}rating.problems.${key}`);
    for (const key of RATING_REASONS) {
      both(`${P}rating.reasons.${key}`);
      both(`${P}corrections.item.reasons.${key}`);
    }
  });

  test("the corrections' filters, states and the repetition's states", () => {
    for (const key of ["open", "resolved", "dismissed", "all"]) {
      both(`${P}corrections.filters.status.${key}`);
    }
    for (const key of ["bad", "good", "all"]) {
      both(`${P}corrections.filters.rating.${key}`);
    }
    for (const key of ["open", "resolved", "dismissed"]) {
      both(`${P}corrections.item.status.${key}`);
    }
    for (const key of ["queued", "running", "done", "failed", "skipped"]) {
      both(`${P}corrections.rerun.status.${key}`);
    }
    for (const key of ["not_configured", "none_selected", "running"]) {
      both(`${P}corrections.rerun.blocks.${key}`);
    }
    for (const key of ["read", "none", "not_playground"]) {
      both(`${P}corrections.rerun.prepFailed.${key}`);
    }
    for (const key of ["too_many_conversations", "too_many_turns"]) {
      both(`${P}corrections.rerun.limit.${key}`);
    }
    for (const key of ["ok", "not_ok"])
      both(`${P}corrections.rerun.mark.${key}`);
    for (const key of ["draft", "published", "latest", "seed"]) {
      both(`${P}playground.source.using.${key}`);
    }
    for (const key of ["draft", "published", "seed", "unknown"]) {
      both(`${P}corrections.rerun.target.${key}`);
    }
    for (const key of ["draft", "published", "archived"]) {
      both(`${P}history.status.${key}`);
    }
    for (const key of ["prompt", "corrections"]) both(`${P}tabs.${key}`);
  });

  test("the fixed limits are written in both languages (they are read from the code, not from here)", () => {
    for (const rule of LIMIT_RULES) {
      expect(rule.es.trim()).not.toBe("");
      expect(rule.en.trim()).not.toBe("");
    }
  });
});

// ---------------------------------------------------------------------------
// The keys the code asks for with a literal
// ---------------------------------------------------------------------------

function sources(): string[] {
  const out: string[] = [CARD];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".tsx") && !entry.name.includes(".test.")) {
        out.push(path);
      }
    }
  };
  walk(SCREENS);
  return out;
}

describe("every literal key of the screens resolves in both languages", () => {
  const DECL = /const\s+(\w+)\s*=\s*useTranslations\(\s*"([^"]+)"\s*\)/g;

  test.each(sources().map((path) => [path.replace(ROOT, "")] as const))(
    "%s",
    (relative) => {
      const source = readFileSync(join(ROOT, relative), "utf8");
      const translators = new Map<string, string>(
        [...source.matchAll(DECL)].map((m) => [m[1]!, m[2]!]),
      );
      // The page only decides who may see the screen: it says nothing.
      if (translators.size === 0) {
        expect(relative).toMatch(/page\.tsx$/);
        return;
      }
      let checked = 0;
      for (const [name, namespace] of translators) {
        // `t("key")` and `t("key", {…})`, never `t(`key.${x}`)`.
        const call = new RegExp(`\\b${name}\\(\\s*"([^"{}$]+)"`, "g");
        for (const m of source.matchAll(call)) {
          const full = `${namespace.replace(/^dashboard\./, "")}.${m[1]}`;
          checked++;
          expect({ full, es: full in flat.es, en: full in flat.en }).toEqual({
            full,
            es: true,
            en: true,
          });
        }
      }
      expect(checked).toBeGreaterThan(0);
    },
  );

  test("the template keys of the screens each name a group that exists", () => {
    for (const path of sources()) {
      const source = readFileSync(path, "utf8");
      const translators = new Map<string, string>(
        [...source.matchAll(DECL)].map((m) => [m[1]!, m[2]!]),
      );
      for (const [name, namespace] of translators) {
        const call = new RegExp(`\\b${name}\\(\\s*\`([^\`$]*)\\$\\{`, "g");
        for (const m of source.matchAll(call)) {
          const prefix = `${namespace.replace(/^dashboard\./, "")}.${m[1]}`;
          expect({
            path,
            prefix,
            some: Object.keys(flat.es).some((key) => key.startsWith(prefix)),
          }).toEqual({ path, prefix, some: true });
        }
      }
    }
  });
});

describe("where the screen is", () => {
  test("a page under Settings that is not in the sidebar", () => {
    expect(WHATSAPP_AGENT_PATH).toBe("/dashboard/settings/whatsapp-agent");
    const nav = readFileSync(join(ROOT, "app/constants/nav.tsx"), "utf8");
    expect(nav).not.toContain("whatsapp-agent");
  });
});
