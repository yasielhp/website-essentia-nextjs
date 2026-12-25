import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The gift card pages (the list, a new one and one card) are for administrators and
 * staff, decided on the SERVER before anything is sent, as the coupons' are:
 * a partner or a client who types the address never sees the screen.
 */

describe("the gift card pages are the team's alone, on the server", () => {
  for (const page of ["page.tsx", "new/page.tsx", "[id]/page.tsx"]) {
    test(page, () => {
      const source = readFileSync(join(import.meta.dir, page), "utf8");
      expect(source).not.toMatch(/^\s*["']use client["']/m);
      const gate =
        'if (role !== "admin" && role !== "staff") redirect("/dashboard");';
      expect(source).toContain(gate);
      expect(source.indexOf("getSessionUser()")).toBeLessThan(
        source.indexOf(gate),
      );
      expect(source.indexOf(gate)).toBeLessThan(source.indexOf("return ("));
    });
  }
});
