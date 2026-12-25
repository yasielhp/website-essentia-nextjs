import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * On a phone every button of the public site takes the whole width of its
 * column (the owner's, 2026-12-25), and its own width from `sm` or `md` up.
 * Read from the source: a `<Button>` says `w-full` (or `flex-1`, when two share
 * a row) or is one of the few listed here, that sit beside something else.
 */

const APP = join(import.meta.dir, "..");

/** File, how many of its buttons keep their own width, and why. */
const BESIDE_SOMETHING: Record<string, [number, string]> = {
  "components/header.tsx": [1, "in the header's bar, beside the menu"],
  "components/ui/signature-pad.tsx": [1, "in the pad's toolbar"],
  "components/sections/booking/steps/coupon-line.tsx": [1, "beside its field"],
  "components/sections/booking/booking-content.tsx": [
    1,
    "stretched by its column",
  ],
  "components/gifts/gift-button.tsx": [1, "its width is the caller's"],
};

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "dashboard" ? [] : files(path);
    }
    return /(?<!\.test)\.tsx$/.test(entry.name) ? [path] : [];
  });

/** The opening tags of the buttons of a source, braces and strings respected. */
function buttonTags(source: string): string[] {
  return [...source.matchAll(/<(?:Button|GiftButton)\b/g)].map((match) => {
    let depth = 0;
    let quote = "";
    let at = match.index + match[0].length;
    for (; at < source.length; at++) {
      const char = source[at]!;
      if (quote) {
        if (char === quote) quote = "";
      } else if (char === '"' || char === "`") quote = char;
      else if (char === "{") depth++;
      else if (char === "}") depth--;
      else if (char === ">" && depth === 0) break;
    }
    return source.slice(match.index, at);
  });
}

describe("the buttons of the public site on a phone", () => {
  const sources = [
    ...files(join(APP, "(site)")),
    ...files(join(APP, "components")),
  ].map((path) => ({
    path: relative(APP, path),
    // Comments name `<Button>` too.
    tags: buttonTags(
      readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ""),
    ),
  }));

  test("it reads the site's buttons", () => {
    expect(sources.flatMap(({ tags }) => tags).length).toBeGreaterThan(80);
  });

  test("each one is as wide as its column, or is on the list", () => {
    const narrow = Object.fromEntries(
      sources
        .map(({ path, tags }) => [
          path,
          tags.filter((tag) => !/\bw-full\b|\bflex-1\b/.test(tag)).length,
        ])
        .filter(([, count]) => count !== 0),
    );
    expect(narrow).toEqual(
      Object.fromEntries(
        Object.entries(BESIDE_SOMETHING).map(([path, [count]]) => [
          path,
          count,
        ]),
      ),
    );
  });

  test("a list's two buttons share a row only once they stop being wide", () => {
    // They do not shrink: two of the whole width in one row leave the screen.
    const source = readFileSync(
      join(APP, "components/sections/wellness/treatment/treatment-section.tsx"),
      "utf8",
    );
    expect(source).toContain("w-full md:w-auto");
    expect(source).not.toContain("sm:flex-row");
  });
});
