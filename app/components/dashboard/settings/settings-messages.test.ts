import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import en from "../../../../messages/en/dashboard.json";
import es from "../../../../messages/es/dashboard.json";

/**
 * Every text the cards of Settings ask for by name is in both languages: a key taken
 * out of a namespace that another card also reads shows as an error on the
 * screen, and neither the build nor TypeScript says so (2026-12-25).
 */
const files = readdirSync(import.meta.dir).filter(
  (name) => /\.tsx?$/.test(name) && !name.includes(".test."),
);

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

/** `namespace.key` for every literal key a file reads. */
function keysOf(source: string): string[] {
  const names = new Map<string, Set<string>>();
  for (const [, name, namespace] of source.matchAll(
    /const (\w+) = useTranslations\(\s*"dashboard\.([\w.-]+)",?\s*\)/g,
  )) {
    names.set(name!, (names.get(name!) ?? new Set()).add(namespace!));
  }
  return [...names].flatMap(([name, namespaces]) => {
    // One name for two namespaces in a file: which is which is not known here.
    if (namespaces.size > 1) return [];
    const [namespace] = namespaces;
    const call = new RegExp(
      `(?<![\\w.])${name}(?:\\.rich)?\\(\\s*"([^"]+)"`,
      "g",
    );
    return [...source.matchAll(call)].map(([, key]) => `${namespace}.${key}`);
  });
}

describe("the texts of Settings", () => {
  const asked = files.flatMap((file) =>
    keysOf(readFileSync(join(import.meta.dir, file), "utf8")).map((key) => ({
      file,
      key,
    })),
  );

  test("are read by name in many places", () => {
    expect(asked.length).toBeGreaterThan(50);
  });

  for (const [locale, messages] of [
    ["es", es],
    ["en", en],
  ] as const) {
    test(`${locale}: every one of them exists`, () => {
      expect(
        asked
          .filter(({ key }) => !has(messages, key))
          .map(({ file, key }) => `${file}: ${key}`),
      ).toEqual([]);
    });
  }
});
