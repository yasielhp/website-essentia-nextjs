import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The welcome windows are configured under SETTINGS (the owner's decision of
 * 2026-11-28): their list is a table in the Settings card, and each window,
 * and a new one, has a page of its own. Those pages are the administrator's
 * alone, decided on the SERVER before anything is sent, the way the Settings
 * page itself decides it: a member of staff or a partner who types the
 * address is sent to the overview and never sees the screen. A page written as
 * a client component would let the screen flash up and leave to an effect.
 */

const DIR = import.meta.dir;
const ROOT = join(DIR, "..", "..", "..", "..", "..");
const read = (path: string) => readFileSync(join(DIR, path), "utf8");
const SETTINGS_PAGE = readFileSync(join(DIR, "..", "page.tsx"), "utf8");
const GATE = 'if (role !== "admin") redirect("/dashboard");';

describe("the pages of a window are the administrator's alone, on the server", () => {
  for (const page of ["new/page.tsx", "[id]/page.tsx"]) {
    test(page, () => {
      const source = read(page);
      expect(source).not.toMatch(/^\s*["']use client["']/m);
      expect(source).toContain(
        'import { getSessionUser } from "@/actions/auth"',
      );
      expect(source).toContain(GATE);
      // The check comes before anything is rendered.
      expect(source.indexOf("getSessionUser()")).toBeLessThan(
        source.indexOf("return ("),
      );
      expect(source.indexOf('redirect("/dashboard")')).toBeLessThan(
        source.indexOf("return ("),
      );
    });
  }

  test("the gate is the Settings page's own, word for word", () => {
    expect(SETTINGS_PAGE).toContain(GATE);
    expect(SETTINGS_PAGE).toContain("const { role } = await getSessionUser();");
    for (const page of ["new/page.tsx", "[id]/page.tsx"]) {
      expect(read(page)).toContain(GATE);
      expect(read(page)).toContain("const { role } = await getSessionUser();");
    }
  });

  test("a new window's page draws the editor with no id; a window's page with the id of its address, read as a promise as Next 16 hands it, and only after the gate", () => {
    expect(read("new/page.tsx")).toContain("<PromoEditor id={null} />");
    const one = read("[id]/page.tsx");
    expect(one).toContain("params: Promise<{ id: string }>");
    expect(one).toContain("const { id } = await params;");
    expect(one).toContain("<PromoEditor id={id} />");
    expect(one.indexOf(GATE)).toBeLessThan(one.indexOf("await params"));
    for (const page of ["new/page.tsx", "[id]/page.tsx"]) {
      expect(read(page)).toContain('from "../_components/promo-editor"');
    }
  });

  test("the bare address is no page: it sends to the windows' card in Settings, which decides who may see it", () => {
    const bare = read("page.tsx");
    expect(bare).toContain("redirect(welcomeWindowCardHref())");
    expect(bare).not.toContain("PromoEditor");
    expect(bare).not.toMatch(/^\s*["']use client["']/m);
  });
});

describe("they live in Settings, and nowhere under Coupons", () => {
  test("the folder of the old address is gone", () => {
    // Written in two pieces so that nothing in the source still names it.
    expect(
      existsSync(join(ROOT, "app/(dashboard)/dashboard/coupons", "popup")),
    ).toBe(false);
  });

  test("the coupons list does not link to them", () => {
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

  test("the sidebar is unchanged: the windows are reached from Settings, not from the menu", () => {
    const nav = readFileSync(join(ROOT, "app/constants/nav.tsx"), "utf8");
    expect(nav).not.toContain("welcome-window");
    expect(nav).not.toContain("popup");
  });
});
