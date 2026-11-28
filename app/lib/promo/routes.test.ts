import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  WELCOME_WINDOW_ANCHOR,
  WELCOME_WINDOW_PATH,
  welcomeWindowCardHref,
  welcomeWindowHref,
} from "./routes";

/**
 * The window is configured under Settings, and its address is written once.
 * The page is a folder of the settings pages, so the address and the folder
 * are tied together here.
 */

const ROOT = join(import.meta.dir, "..", "..", "..");

describe("the address of the welcome window's page", () => {
  test("is under Settings, on a fixed segment of its own", () => {
    expect(WELCOME_WINDOW_PATH).toBe("/dashboard/settings/welcome-window");
    expect(welcomeWindowHref()).toBe("/dashboard/settings/welcome-window");
  });

  test("is no longer under Coupons: nothing is left at the old address", () => {
    expect(welcomeWindowHref()).not.toContain("/coupons");
    expect(welcomeWindowHref()).not.toContain("popup");
  });

  test("is the folder the page lives in, so a rename of one cannot leave the other", () => {
    const folder = WELCOME_WINDOW_PATH.replace(
      /^\/dashboard\//,
      "app/(dashboard)/dashboard/",
    );
    expect(readFileSync(join(ROOT, folder, "page.tsx"), "utf8")).toContain(
      "PromoEditor",
    );
  });
});

describe("where the crumb leads back to", () => {
  test("Settings, at the window's card", () => {
    expect(welcomeWindowCardHref()).toBe(
      "/dashboard/settings#settings-welcome-window",
    );
  });

  test("the anchor is the id the settings page gives the card (`settings-<id>`)", () => {
    const sections = readFileSync(
      join(ROOT, "app/(dashboard)/dashboard/settings/settings-sections.tsx"),
      "utf8",
    );
    expect(sections).toContain('<SettingsCard id="welcome-window">');
    expect(WELCOME_WINDOW_ANCHOR).toBe("settings-welcome-window");
    expect(sections).toContain("id={`settings-${id}`}");
  });
});
