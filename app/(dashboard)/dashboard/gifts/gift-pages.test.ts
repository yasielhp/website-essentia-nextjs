import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The gift card pages (the list and a new one) are for administrators and
 * staff, decided on the SERVER before anything is sent, as the coupons' are:
 * a partner or a client who types the address never sees the screen.
 */

describe("the gift card pages are the team's alone, on the server", () => {
  for (const page of ["page.tsx", "new/page.tsx"]) {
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

  test("catalog/page.tsx: what can be given is an administrator's to choose", () => {
    const source = readFileSync(
      join(import.meta.dir, "catalog/page.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/^\s*["']use client["']/m);
    const gate = 'if (role !== "admin") redirect("/dashboard");';
    expect(source).toContain(gate);
    expect(source.indexOf("getSessionUser()")).toBeLessThan(
      source.indexOf(gate),
    );
    expect(source.indexOf(gate)).toBeLessThan(source.indexOf("return ("));
  });
});
