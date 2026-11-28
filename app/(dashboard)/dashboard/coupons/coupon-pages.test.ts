import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The pages of coupons (the list, a new one, one, and the promotional window)
 * are for administrators, decided on the SERVER
 * before anything is sent (as Settings does): a member of staff or a partner
 * who types the address is sent to the overview and never sees the screen. The
 * campaigns pages have no such gate (they rely on the sidebar and on the
 * actions), which is why this is pinned here: a page written as a client
 * component would let the screen flash up and leave to an effect.
 */

const DIR = import.meta.dir;
const PAGES = [
  "page.tsx",
  "new/page.tsx",
  "[id]/page.tsx",
  // The promotional window (the modal visitors see): one setting, the same gate.
  "popup/page.tsx",
];
const read = (path: string) => readFileSync(join(DIR, path), "utf8");

describe("the coupon pages are the administrator's alone, on the server", () => {
  for (const page of PAGES) {
    test(page, () => {
      const source = read(page);
      expect(source).not.toMatch(/^\s*["']use client["']/m);
      expect(source).toContain(
        'import { getSessionUser } from "@/actions/auth"',
      );
      expect(source).toContain('if (role !== "admin") redirect("/dashboard");');
      // The check comes before anything is rendered.
      expect(source.indexOf("getSessionUser()")).toBeLessThan(
        source.indexOf("return ("),
      );
      expect(source.indexOf('redirect("/dashboard")')).toBeLessThan(
        source.indexOf("return ("),
      );
    });
  }

  test("the promotional window's page is a fixed segment beside the coupon's own, so it is never read as an id", () => {
    // `popup` is its own folder: Next matches a fixed segment before `[id]`.
    expect(readFileSync(join(DIR, "popup/page.tsx"), "utf8")).toContain(
      "PromoEditor",
    );
    expect(read("[id]/page.tsx")).not.toContain("popup");
  });

  test("the list leads to it from a button beside 'New coupon'", () => {
    const list = readFileSync(join(DIR, "_components/coupon-list.tsx"), "utf8");
    expect(list).toContain("promoModalHref()");
    expect(list).toContain('t("popup.link")');
    expect(list.indexOf("promoModalHref()")).toBeLessThan(
      list.indexOf("newCouponHref()", list.indexOf("promoModalHref()")),
    );
  });

  test("the page of one coupon reads its id from the route as a promise, as Next 16 hands it", () => {
    const source = read("[id]/page.tsx");
    expect(source).toContain("params: Promise<{ id: string }>");
    expect(source).toContain("await params");
  });

  test("staff and partners get the two screens they act on: no coupons in their sidebar", () => {
    const shell = readFileSync(join(DIR, "../../dashboard-shell.tsx"), "utf8");
    const restricted = shell.slice(
      shell.indexOf("const restrictedNavLinks"),
      shell.indexOf("];", shell.indexOf("const restrictedNavLinks")),
    );
    expect(restricted).not.toContain("coupons");
    expect(restricted).toContain('"overview"');
    expect(restricted).toContain('"bookings"');
    expect(shell).toMatch(
      /role as Role\) === "partner" \|\| \(role as Role\) === "staff"\s*\? restrictedNavLinks\s*: navLinks/,
    );
  });
});
