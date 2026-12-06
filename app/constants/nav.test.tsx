import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "../../messages/en/dashboard.json";
import es from "../../messages/es/dashboard.json";
import { COUPONS_PATH } from "@/lib/coupons/routes";
import { navIcons, navLinks } from "./nav";

describe("the sidebar", () => {
  test("Messages is not in it: it is a page of Settings, in the account menu", () => {
    expect(navLinks.map((l) => l.key)).not.toContain("messages");
    expect(navLinks.some((l) => l.href.includes("/messages"))).toBe(false);
    expect(Object.keys(navIcons)).not.toContain("messages");
  });

  test("every entry has an icon and a name in both languages, and no name or icon is left without an entry", () => {
    const keys = navLinks.map((l) => l.key).sort();
    expect(Object.keys(navIcons).sort()).toEqual(keys);
    for (const messages of [es, en]) {
      const names = messages.nav as Record<string, string>;
      for (const key of keys) expect(names[key]?.trim()).toBeTruthy();
      // `settings` is the account menu's; every other name is a sidebar entry.
      expect(
        Object.keys(names)
          .filter((k) => k !== "settings")
          .sort(),
      ).toEqual(keys);
    }
  });

  test("no entry of the sidebar is Settings or under it, so none can be marked on the pages of Messages", () => {
    for (const { href } of navLinks) {
      const underSettings =
        "/dashboard/settings/messages".startsWith(href + "/") &&
        href !== "/dashboard";
      expect(underSettings).toBe(false);
      expect(href.startsWith("/dashboard/settings")).toBe(false);
    }
  });
});

describe("Coupons is in the sidebar for administrators", () => {
  test("an entry with its own icon, pointing at the list, named in both languages", () => {
    const entry = navLinks.find((l) => l.key === "coupons");
    expect(entry?.href).toBe(COUPONS_PATH);
    expect(entry?.href).toBe("/dashboard/coupons");
    expect(navIcons.coupons).toBeTruthy();
    expect(es.nav.coupons).toBe("Cupones");
    expect(en.nav.coupons).toBe("Coupons");
  });

  test("it sits beside Campaigns, which it belongs with", () => {
    const keys = navLinks.map((l) => l.key);
    expect(keys.indexOf("coupons")).toBe(keys.indexOf("campaigns") + 1);
  });

  test("it is not under Settings, and on its pages no other entry of the sidebar is marked", () => {
    expect(COUPONS_PATH.startsWith("/dashboard/settings")).toBe(false);
    // The shell's own rule (`isNavActive`): the overview only on its own page,
    // every other entry on its page and under it.
    const active = (href: string, pathname: string) =>
      href === "/dashboard"
        ? pathname === href
        : pathname === href || pathname.startsWith(href + "/");
    for (const page of [
      COUPONS_PATH,
      `${COUPONS_PATH}/new`,
      `${COUPONS_PATH}/abc`,
    ]) {
      expect(
        navLinks.filter((l) => active(l.href, page)).map((l) => l.key),
      ).toEqual(["coupons"]);
    }
  });
});

describe("WhatsApp is in the sidebar for administrators only", () => {
  const shell = readFileSync(
    join(import.meta.dir, "../(dashboard)/dashboard-shell.tsx"),
    "utf8",
  );

  test("an entry with its own icon, pointing at the inbox, named in both languages", () => {
    const entry = navLinks.find((l) => l.key === "whatsapp");
    expect(entry?.href).toBe("/dashboard/whatsapp");
    expect(navIcons.whatsapp).toBeTruthy();
    expect(es.nav.whatsapp).toBe("WhatsApp");
    expect(en.nav.whatsapp).toBe("WhatsApp");
  });

  test("it sits right after Coupons, so the order the coupons' tests pin is kept", () => {
    const keys = navLinks.map((l) => l.key);
    expect(keys.indexOf("whatsapp")).toBe(keys.indexOf("coupons") + 1);
    expect(keys.indexOf("coupons")).toBe(keys.indexOf("campaigns") + 1);
  });

  test("staff and partners are handed the short list, which has no WhatsApp: the entry is not theirs", () => {
    const restricted = shell.slice(
      shell.indexOf("const restrictedNavLinks"),
      shell.indexOf("];", shell.indexOf("const restrictedNavLinks")),
    );
    expect(restricted).not.toContain("whatsapp");
    expect(restricted).toContain('"overview"');
    expect(restricted).toContain('"bookings"');
    // The rule that picks the list is the one Coupons relies on: anybody who
    // is not a partner or a member of staff gets the whole one.
    expect(shell).toMatch(
      /role as Role\) === "partner" \|\| \(role as Role\) === "staff"\s*\? restrictedNavLinks\s*: navLinks/,
    );
  });

  test("it is not under Settings, and on its pages no other entry of the sidebar is marked", () => {
    const entry = navLinks.find((l) => l.key === "whatsapp")!;
    expect(entry.href.startsWith("/dashboard/settings")).toBe(false);
    const active = (href: string, pathname: string) =>
      href === "/dashboard"
        ? pathname === href
        : pathname === href || pathname.startsWith(href + "/");
    for (const page of [entry.href, `${entry.href}?c=abc`.split("?")[0]!]) {
      expect(
        navLinks.filter((l) => active(l.href, page)).map((l) => l.key),
      ).toEqual(["whatsapp"]);
    }
  });

  test("the icon is the counter's: drawn by a client component that reads the shared store, never by the nav itself", () => {
    const icon = readFileSync(
      join(
        import.meta.dir,
        "../(dashboard)/dashboard/whatsapp/_components/nav-icon.tsx",
      ),
      "utf8",
    );
    expect(icon.trimStart().startsWith('"use client"')).toBe(true);
    expect(icon).toContain("useCounts()");
    const nav = readFileSync(join(import.meta.dir, "nav.tsx"), "utf8");
    expect(nav).toContain("whatsapp: <WhatsAppNavIcon />");
  });
});
