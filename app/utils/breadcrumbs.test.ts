import { describe, expect, test } from "bun:test";
import { getBreadcrumbs } from "./breadcrumbs";

// "Settings" leads back to the card the page came from.
const SETTINGS = {
  key: "sections.settings",
  href: "/dashboard/settings#settings-messages",
};

describe("the crumbs of a message's own page: Settings, the message", () => {
  test("Settings (back to its card of messages), then the message", () => {
    expect(
      getBreadcrumbs("/dashboard/settings/messages/email/booking_confirmed/es"),
    ).toEqual([
      SETTINGS,
      {
        messageRow: {
          channel: "email",
          key: "booking_confirmed",
          locale: "es",
        },
      },
    ]);
  });
  test("a WhatsApp page says so", () => {
    expect(
      getBreadcrumbs("/dashboard/settings/messages/whatsapp/booking_paid/en"),
    ).toEqual([
      SETTINGS,
      {
        messageRow: { channel: "whatsapp", key: "booking_paid", locale: "en" },
      },
    ]);
  });
  test("a trailing slash changes nothing", () => {
    expect(
      getBreadcrumbs(
        "/dashboard/settings/messages/email/booking_confirmed/es/",
      ),
    ).toHaveLength(2);
  });
  test("an address that is no page has no message crumb", () => {
    for (const path of [
      "/dashboard/settings/messages/email/nope/es",
      "/dashboard/settings/messages/email/booking_reminder/en",
      "/dashboard/settings/messages/whatsapp/booking_received/es",
    ]) {
      const crumbs = getBreadcrumbs(path);
      expect(crumbs.some((c) => "messageRow" in c)).toBe(false);
    }
  });
});

describe("the list of messages is a card of Settings, not a page", () => {
  test("Settings itself is one crumb: there is no Messages section or page to name", () => {
    expect(getBreadcrumbs("/dashboard/settings")).toEqual([
      { key: "sections.settings" },
    ]);
    for (const path of [
      "/dashboard/messages",
      "/dashboard/settings/messages",
    ]) {
      expect(
        getBreadcrumbs(path).every((c) => c.key !== "sections.messages"),
      ).toBe(true);
    }
  });
  test("the word Messages is no crumb of the message pages either", () => {
    for (const crumb of getBreadcrumbs(
      "/dashboard/settings/messages/email/booking_confirmed/es",
    )) {
      expect(crumb.key).not.toBe("sections.messages");
    }
  });
});

describe("the other sections are as they were", () => {
  test("Settings itself, its other pages, a sub-list and the overview", () => {
    expect(getBreadcrumbs("/dashboard/settings")).toEqual([
      { key: "sections.settings" },
    ]);
    expect(getBreadcrumbs("/dashboard/campaigns/segments")).toEqual([
      { key: "sections.campaigns", href: "/dashboard/campaigns" },
      { key: "leaves.segments" },
    ]);
    expect(getBreadcrumbs("/dashboard")).toEqual([
      { key: "sections.overview" },
    ]);
  });
});

describe("the page of a new WhatsApp template", () => {
  test("reads Settings (back to the templates card) › New WhatsApp template", () => {
    expect(
      getBreadcrumbs("/dashboard/settings/whatsapp-templates/new"),
    ).toEqual([
      {
        key: "sections.settings",
        href: "/dashboard/settings#settings-whatsapp-templates",
      },
      { key: "leaves.newWhatsAppTemplate" },
    ]);
  });
});

describe("the coupon screens", () => {
  const ID = "3f1c2b8e-5a47-4d0e-9a52-7b6f0c1d2e34";

  test("the list is one crumb, the section", () => {
    expect(getBreadcrumbs("/dashboard/coupons")).toEqual([
      { key: "sections.coupons" },
    ]);
  });

  test("a new coupon reads Coupons (back to the list) › New coupon, not the generic 'New'", () => {
    expect(getBreadcrumbs("/dashboard/coupons/new")).toEqual([
      { key: "sections.coupons", href: "/dashboard/coupons" },
      { key: "leaves.newCoupon" },
    ]);
  });

  test("a coupon's page has the list as its parent and, while it is read, the generic leaf: the shell swaps in its code (a dynamic label)", () => {
    expect(getBreadcrumbs(`/dashboard/coupons/${ID}`)).toEqual([
      { key: "sections.coupons", href: "/dashboard/coupons" },
      { key: "leaves.edit" },
    ]);
  });

  test("a trailing slash changes nothing", () => {
    expect(getBreadcrumbs("/dashboard/coupons/new/")).toEqual(
      getBreadcrumbs("/dashboard/coupons/new"),
    );
  });

  test("a segment called 'new' somewhere deeper is not the new-coupon page", () => {
    expect(
      getBreadcrumbs("/dashboard/coupons/new/extra").some(
        (c) => c.key === "leaves.newCoupon",
      ),
    ).toBe(false);
  });
});

describe("the welcome window's page", () => {
  test("reads Settings (back to the window's card) › Welcome window, not the raw segment", () => {
    expect(getBreadcrumbs("/dashboard/settings/welcome-window")).toEqual([
      {
        key: "sections.settings",
        href: "/dashboard/settings#settings-welcome-window",
      },
      { key: "leaves.welcomeWindow" },
    ]);
    expect(getBreadcrumbs("/dashboard/settings/welcome-window/")).toEqual(
      getBreadcrumbs("/dashboard/settings/welcome-window"),
    );
  });

  test("it is no longer a page of Coupons: the old address reads as a plain segment, never as the window", () => {
    expect(
      getBreadcrumbs(["/dashboard/coupons", "popup"].join("/")).some(
        (c) => c.key === "leaves.welcomeWindow",
      ),
    ).toBe(false);
  });

  test("a segment of that name somewhere deeper is not the window's page", () => {
    expect(
      getBreadcrumbs("/dashboard/settings/welcome-window/extra").some(
        (c) => c.key === "leaves.welcomeWindow",
      ),
    ).toBe(false);
  });
});
