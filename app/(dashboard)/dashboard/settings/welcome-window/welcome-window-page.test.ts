import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The welcome window is configured under SETTINGS (the owner's decision of
 * 2026-11-28), and its page is the administrator's alone, decided on the
 * SERVER before anything is sent, the way the Settings page itself decides it:
 * a member of staff or a partner who types the address is sent to the overview
 * and never sees the screen. A page written as a client component would let
 * the screen flash up and leave to an effect.
 */

const DIR = import.meta.dir;
const ROOT = join(DIR, "..", "..", "..", "..", "..");
const PAGE = readFileSync(join(DIR, "page.tsx"), "utf8");
const SETTINGS_PAGE = readFileSync(join(DIR, "..", "page.tsx"), "utf8");

describe("the welcome window's page is the administrator's alone, on the server", () => {
  test("it is not a client component and asks who is calling before it draws anything", () => {
    expect(PAGE).not.toMatch(/^\s*["']use client["']/m);
    expect(PAGE).toContain('import { getSessionUser } from "@/actions/auth"');
    expect(PAGE).toContain('if (role !== "admin") redirect("/dashboard");');
    expect(PAGE.indexOf("getSessionUser()")).toBeLessThan(
      PAGE.indexOf("return ("),
    );
    expect(PAGE.indexOf('redirect("/dashboard")')).toBeLessThan(
      PAGE.indexOf("return ("),
    );
  });

  test("the gate is the Settings page's own, word for word", () => {
    const gate = 'if (role !== "admin") redirect("/dashboard");';
    expect(SETTINGS_PAGE).toContain(gate);
    expect(PAGE).toContain(gate);
    expect(SETTINGS_PAGE).toContain("const { role } = await getSessionUser();");
    expect(PAGE).toContain("const { role } = await getSessionUser();");
  });

  test("it draws the editor and nothing outside it", () => {
    expect(PAGE).toContain("<PromoEditor />");
    expect(PAGE).toContain('from "./_components/promo-editor"');
  });
});

describe("it lives in Settings, and nowhere under Coupons", () => {
  test("the folder of the old address is gone", () => {
    // Written in two pieces so that nothing in the source still names it.
    expect(
      existsSync(join(ROOT, "app/(dashboard)/dashboard/coupons", "popup")),
    ).toBe(false);
  });

  test("the coupons list does not link to it any more", () => {
    const list = readFileSync(
      join(
        ROOT,
        "app/(dashboard)/dashboard/coupons/_components/coupon-list.tsx",
      ),
      "utf8",
    );
    expect(list).not.toContain("welcomeWindow");
    expect(list).not.toContain("popup");
    expect(list).not.toContain("promoModal");
  });

  test("the sidebar is unchanged: the window is reached from Settings, not from the menu", () => {
    const nav = readFileSync(join(ROOT, "app/constants/nav.tsx"), "utf8");
    expect(nav).not.toContain("welcome-window");
    expect(nav).not.toContain("popup");
  });
});
