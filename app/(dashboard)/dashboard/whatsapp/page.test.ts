import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The inbox page is the administrator's alone, decided on the SERVER before
 * anything is sent (as Settings and Coupons do): a member of staff or a partner
 * who types the address is sent to the overview and never loads the screen. A
 * client component that decided it in an effect would flash the conversations
 * up first. The routes and the actions behind it ask again.
 */

const source = readFileSync(join(import.meta.dir, "page.tsx"), "utf8");

describe("the inbox page is the administrator's alone, on the server", () => {
  test("it is a server component that asks who is signed in and sends everybody else away", () => {
    expect(source).not.toMatch(/^\s*["']use client["']/m);
    expect(source).toContain('import { getSessionUser } from "@/actions/auth"');
    expect(source).toContain('if (role !== "admin") redirect("/dashboard");');
  });

  test("the check comes before anything is rendered", () => {
    expect(source.indexOf("getSessionUser()")).toBeLessThan(
      source.indexOf("return ("),
    );
    expect(source.indexOf('redirect("/dashboard")')).toBeLessThan(
      source.indexOf("return ("),
    );
  });

  test("it renders the screen and nothing else, inside the boundary the address's query needs", () => {
    expect(source).toContain("<InboxScreen />");
    expect(source).toContain("<Suspense");
  });
});
