import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import bookingEn from "../../../messages/en/booking.json";
import consentEn from "../../../messages/en/consent.json";
import dashboardEn from "../../../messages/en/dashboard.json";
import bookingEs from "../../../messages/es/booking.json";
import consentEs from "../../../messages/es/consent.json";
import dashboardEs from "../../../messages/es/dashboard.json";

/**
 * Every text a dashboard screen asks for by name is in both languages. A wrong
 * namespace shows the key itself on the screen, and neither the build nor
 * TypeScript says so (2026-12-25).
 *
 * Only what can be read off the source: a translator bound in the same file.
 * A key held in a variable, or a translator passed down as a prop, is not seen.
 */
const root = join(import.meta.dir, "..");
const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
  (name) => /\.tsx?$/.test(name) && !name.includes(".test."),
);

/** What `getDashboardMessages` hands the dashboard. */
const locales = {
  es: { dashboard: dashboardEs, consent: consentEs, booking: bookingEs },
  en: { dashboard: dashboardEn, consent: consentEn, booking: bookingEn },
};

const has = (messages: unknown, path: string) =>
  path
    .split(".")
    .reduce<unknown>(
      (node, key) =>
        node && typeof node === "object"
          ? (node as Record<string, unknown>)[key]
          : undefined,
      messages,
    ) !== undefined;

type Asked = { file: string; keys: string[] };

/**
 * One entry per literal key a file reads, with the full path under each
 * namespace its translator's name is bound to: a file that uses `t` for two
 * namespaces is satisfied by either, since which is which is not known here.
 * Of a key that is finished at run time (`a.${b}`, `"a." + b`) only the whole
 * segments before the variable are checked.
 */
function askedBy(file: string): Asked[] {
  const source = readFileSync(join(root, file), "utf8");
  const names = new Map<string, Set<string>>();
  for (const [, name, namespace] of source.matchAll(
    /const (\w+) = useTranslations\(\s*"([\w.-]+)",?\s*\)/g,
  )) {
    names.set(name!, (names.get(name!) ?? new Set()).add(namespace!));
  }
  return [...names].flatMap(([name, namespaces]) => {
    const call = new RegExp(
      `(?<![\\w.])${name}(?:\\.rich|\\.raw|\\.markup)?\\(\\s*(["\`])((?:(?!\\1)[^\\n])+)\\1(\\s*\\+)?`,
      "g",
    );
    return [...source.matchAll(call)].flatMap(([, , text, concatenated]) => {
      const [fixed] = text!.split("${");
      const key =
        fixed === text && !concatenated
          ? text!
          : fixed!.slice(0, Math.max(fixed!.lastIndexOf("."), 0));
      if (!key) return [];
      return [
        { file, keys: [...namespaces].map((space) => `${space}.${key}`) },
      ];
    });
  });
}

describe("the texts of the dashboard", () => {
  const asked = files.flatMap(askedBy);

  test("are read by name in many places", () => {
    expect(asked.length).toBeGreaterThan(500);
  });

  for (const [locale, messages] of Object.entries(locales)) {
    test(`${locale}: every one of them exists`, () => {
      expect(
        asked
          .filter(({ keys }) => !keys.some((key) => has(messages, key)))
          .map(({ file, keys }) => `${file}: ${keys.join(" | ")}`),
      ).toEqual([]);
    });
  }
});
