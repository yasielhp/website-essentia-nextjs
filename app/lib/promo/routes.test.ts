import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  NEW_WELCOME_WINDOW_SEGMENT,
  WELCOME_WINDOW_ANCHOR,
  WELCOME_WINDOW_PATH,
  newWelcomeWindowHref,
  welcomeWindowCardHref,
  welcomeWindowHref,
} from "./routes";

/**
 * The windows are configured under Settings, and their addresses are written
 * once. The pages are folders of the settings pages, so the addresses and the
 * folders are tied together here.
 */

const ROOT = join(import.meta.dir, "..", "..", "..");
const FOLDER = WELCOME_WINDOW_PATH.replace(
  /^\/dashboard\//,
  "app/(dashboard)/dashboard/",
);
const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";

describe("the addresses of the windows' pages", () => {
  test("are under Settings, in a folder of their own", () => {
    expect(WELCOME_WINDOW_PATH).toBe("/dashboard/settings/welcome-window");
    expect(newWelcomeWindowHref()).toBe(
      "/dashboard/settings/welcome-window/new",
    );
    expect(welcomeWindowHref(ID)).toBe(
      `/dashboard/settings/welcome-window/${ID}`,
    );
  });

  test("an id is encoded, so a link built from anything else cannot leave the folder", () => {
    expect(welcomeWindowHref("../coupons")).toBe(
      "/dashboard/settings/welcome-window/..%2Fcoupons",
    );
    expect(welcomeWindowHref("a?b#c")).toBe(
      "/dashboard/settings/welcome-window/a%3Fb%23c",
    );
  });

  test("are no longer under Coupons: nothing is left at the old address", () => {
    for (const href of [newWelcomeWindowHref(), welcomeWindowHref(ID)]) {
      expect(href).not.toContain("/coupons");
      expect(href).not.toContain("popup");
    }
  });

  test("are the folders the pages live in, so a rename of one cannot leave the other", () => {
    expect(NEW_WELCOME_WINDOW_SEGMENT).toBe("new");
    expect(
      readFileSync(join(ROOT, FOLDER, "new", "page.tsx"), "utf8"),
    ).toContain("PromoEditor");
    expect(
      readFileSync(join(ROOT, FOLDER, "[id]", "page.tsx"), "utf8"),
    ).toContain("PromoEditor");
  });

  test("the bare folder is no page of its own: it sends to the card", () => {
    const bare = readFileSync(join(ROOT, FOLDER, "page.tsx"), "utf8");
    expect(bare).toContain("redirect(welcomeWindowCardHref())");
    expect(bare).not.toContain("PromoEditor");
    expect(existsSync(join(ROOT, FOLDER, "[id]"))).toBe(true);
  });
});

describe("where the pages lead back to", () => {
  test("Settings, at the windows' card", () => {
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
    expect(
      readFileSync(
        join(ROOT, "app/components/dashboard/settings/settings-card.tsx"),
        "utf8",
      ),
    ).toContain("id={`settings-${id}`}");
  });
});
