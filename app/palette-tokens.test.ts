import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * `globals.css` resets Tailwind's palette (`--color-*: initial`) and defines
 * its own. A class that names a shade the file does not define generates NO
 * CSS at all: the text keeps the inherited colour, a border falls back to
 * `currentColor`, a background stays transparent. Until 2026-12-06
 * `petroleum-200/300/600`, `sand-300/400` and three others were used more
 * than 160 times and never defined (a "muted" grey was as dark as the text
 * around it, a light border was dark). Every colour class of the app, and
 * every `var(--color-…)` in its CSS, must name a defined token.
 */
const ROOT = import.meta.dir;
const css = readFileSync(join(ROOT, "globals.css"), "utf8");
const defined = new Set(
  [...css.matchAll(/--color-([a-z]+-\d+)\s*:/g)].map((m) => m[1]!),
);
const families = [...new Set([...defined].map((t) => t.split("-")[0]!))];

const PREFIXES =
  "bg|text|border(?:-[trblxyse])?|ring(?:-offset)?|fill|stroke|outline|divide|placeholder|from|via|to|accent|caret|decoration|shadow";
const CLASS = new RegExp(
  `(?<![\\w-])(?:[\\w-]+:)*(?:${PREFIXES})-((?:${families.join("|")})-\\d+)(?![\\w-])`,
  "g",
);
const CSS_VAR = /var\(--color-([a-z]+-\d+)\)/g;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

describe("palette tokens", () => {
  const uses = sources(ROOT).flatMap((path) => {
    const text = readFileSync(path, "utf8");
    const pattern = path.endsWith(".css") ? CSS_VAR : CLASS;
    return [...text.matchAll(pattern)].map((m) => ({
      where: relative(ROOT, path),
      token: m[1]!,
    }));
  });

  test("the scan finds the palette in use", () => {
    expect(families).toEqual(
      expect.arrayContaining(["petroleum", "sand", "red"]),
    );
    expect(uses.length).toBeGreaterThan(1000);
  });

  test("every colour class and CSS variable names a token defined in globals.css", () => {
    const missing = uses
      .filter((u) => !defined.has(u.token))
      .map((u) => `${u.where}: ${u.token}`);
    expect(missing).toEqual([]);
  });

  test("the shades that used to be missing are defined, between their neighbours", () => {
    const value = (token: string) =>
      css.match(new RegExp(`--color-${token}\\s*:\\s*(#[0-9a-f]{6})`))?.[1];
    const lightness = (token: string) => {
      const hex = value(token)!;
      return [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16))
        .reduce((a, b) => a + b, 0);
    };
    for (const [lighter, token, darker] of [
      ["petroleum-100", "petroleum-200", "petroleum-300"],
      ["petroleum-200", "petroleum-300", "petroleum-400"],
      ["petroleum-500", "petroleum-600", "petroleum-700"],
      ["sand-200", "sand-300", "sand-400"],
      ["sand-300", "sand-400", "sand-500"],
    ] as const) {
      expect(value(token)).toBeDefined();
      expect(lightness(token)).toBeLessThan(lightness(lighter));
      expect(lightness(token)).toBeGreaterThan(lightness(darker));
    }
  });
});
