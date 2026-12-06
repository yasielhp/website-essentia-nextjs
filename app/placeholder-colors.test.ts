import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * `globals.css` resets Tailwind's palette (`--color-*: initial`) and defines
 * its own. A class naming a shade that is not defined there generates nothing:
 * a placeholder with such a colour fell back to the browser's own, almost
 * invisible on the sand and white fields (seen on the booking form,
 * 2026-12-06). Every placeholder colour must be a defined token, and on the
 * light fields it is `petroleum-400` (6.1:1 on white, 5.2:1 on sand-100).
 */
const ROOT = import.meta.dir;
const css = readFileSync(join(ROOT, "globals.css"), "utf8");
const defined = new Set(
  [...css.matchAll(/--color-([a-z]+-\d+):/g)].map((m) => m[1]),
);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(tsx?|css)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
  });
}

describe("placeholder colours", () => {
  const uses = sources(ROOT).flatMap((path) =>
    [
      ...readFileSync(path, "utf8").matchAll(
        /placeholder:text-([a-z]+-\d+)(?:\/\d+)?/g,
      ),
    ].map((m) => ({ path, token: m[1] })),
  );

  test("there are placeholders to check", () => {
    expect(uses.length).toBeGreaterThan(20);
  });

  test("every placeholder colour is a token defined in globals.css", () => {
    const undefinedUses = uses
      .filter((u) => !defined.has(u.token))
      .map((u) => `${u.path.replace(ROOT, "app")}: ${u.token}`);
    expect(undefinedUses).toEqual([]);
  });

  test("no placeholder on a light field uses the near-invisible petroleum-100", () => {
    expect(uses.filter((u) => u.token === "petroleum-100")).toEqual([]);
  });
});
