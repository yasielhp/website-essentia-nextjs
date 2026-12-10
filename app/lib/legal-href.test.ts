import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { legalHref } from "./legal-href";

describe("legalHref", () => {
  test("the Spanish site links the Spanish page", () => {
    expect(legalHref("es", "/privacy")).toBe("/es/privacy");
    expect(legalHref("es", "/terms")).toBe("/es/terms");
    expect(legalHref("es", "/cookies")).toBe("/es/cookies");
  });

  test("English, and any other language, links the unprefixed page", () => {
    expect(legalHref("en", "/privacy")).toBe("/privacy");
    expect(legalHref("en", "/terms")).toBe("/terms");
    expect(legalHref("fr", "/cookies")).toBe("/cookies");
  });
});

/** Every .tsx under `app/`, tests left out. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      out.push(...sources(path));
    } else if (name.endsWith(".tsx") && !name.includes(".test.")) {
      out.push(path);
    }
  }
  return out;
}

describe("no legal link is left unlocalised", () => {
  test('no component writes href="/privacy", "/terms" or "/cookies" as a literal', () => {
    // A literal on `next/link` (or `<a>`) always opens the English page; the
    // address goes through `legalHref` (or `getPathname`) instead. Text read
    // from the source: a reminder, not a barrier.
    const offenders = sources(join(import.meta.dir, ".."))
      .map((file) => ({
        file,
        hits: readFileSync(file, "utf8").match(
          /href=\{?["'`]\/(privacy|terms|cookies)["'`]/g,
        ),
      }))
      .filter((entry) => entry.hits)
      .map((entry) => entry.file.slice(entry.file.indexOf("app/")));
    expect(offenders).toEqual([]);
  });
});
