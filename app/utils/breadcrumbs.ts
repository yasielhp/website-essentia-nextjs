import {
  messageListHref,
  parseMessageRoute,
  whatsappTemplatesHref,
} from "@/lib/messages/message-route";
import { COUPONS_PATH } from "@/lib/coupons/routes";
import { GIFTS_PATH } from "@/lib/gifts/routes";
import {
  NEW_WELCOME_WINDOW_SEGMENT,
  welcomeWindowCardHref,
} from "@/lib/promo/routes";

const UUID_RE = /^[0-9a-f-]{36}$/i;

/**
 * A crumb carries either a message key under `dashboard.breadcrumbs` or, when
 * the path segment maps to nothing known, the raw segment as a literal label.
 * Resolving the key is the caller's job — this module stays free of any
 * translation runtime so it can be used from both server and client.
 */
export type Breadcrumb = {
  key?: string;
  label?: string;
  href?: string;
  /**
   * A message's own page: the caller names it from the catalogue ("Booking
   * confirmed · Spanish"), which needs the translations this module has not.
   */
  messageRow?: {
    channel: "email" | "whatsapp";
    key: string;
    locale: "es" | "en";
  };
};

const SECTION_KEYS: Record<string, string> = {
  blog: "sections.blog",
  campaigns: "sections.campaigns",
  coupons: "sections.coupons",
  gifts: "sections.gifts",
  // The inbox: its name is a brand («WhatsApp»), not the URL's lower case.
  whatsapp: "sections.whatsapp",
  bookings: "sections.bookings",
  contacts: "sections.users",
  subscriptions: "sections.subscriptions",
  staff: "sections.users",
  users: "sections.users",
  races: "sections.races",
  education: "sections.education",
  transactions: "sections.transactions",
  account: "sections.account",
  settings: "sections.settings",
};

// Sections whose canonical list URL differs from /dashboard/<section>
const SECTION_HREFS: Record<string, string> = {
  contacts: "/dashboard/users",
  staff: "/dashboard/users",
};

const LEAF_KEYS: Record<string, string> = {
  new: "leaves.new",
  partner: "leaves.partner",
  edit: "leaves.edit",
  consent: "leaves.consent",
  registrations: "leaves.registrations",
  checkin: "leaves.checkin",
  enrollees: "leaves.enrollees",
  categories: "leaves.categories",
  // The blog's bylines: Blog › Authors.
  authors: "leaves.authors",
  staff: "leaves.staff",
  segments: "leaves.segments",
  // The WhatsApp agent's screen, a page of its own under Settings:
  // Settings › WhatsApp agent. A fixed word, so the generic leaf would print
  // the segment as it is.
  "whatsapp-agent": "leaves.whatsappAgent",
};

/** Segments that are lists of their own inside a section. */
const SUB_LISTS = new Set(["segments"]);

function crumb(map: Record<string, string>, segment: string): Breadcrumb {
  const key = map[segment];
  return key ? { key } : { label: segment };
}

export function getBreadcrumbs(pathname: string): Breadcrumb[] {
  const after = pathname.replace(/^\/dashboard\/?/, "");
  if (!after) return [{ key: "sections.overview" }];

  const segments = after.split("/").filter(Boolean);
  const [section, ...rest] = segments;
  const sectionCrumb = crumb(SECTION_KEYS, section);
  const sectionHref = SECTION_HREFS[section] ?? `/dashboard/${section}`;

  if (rest.length === 0) return [sectionCrumb];

  // A message's own page lives under Settings: Settings › the message. The
  // list is a card of the settings page, so "Settings" leads back to that card.
  if (section === "settings" && rest[0] === "messages") {
    const route =
      rest.length === 4 ? parseMessageRoute(rest[1], rest[2], rest[3]) : null;
    if (route?.ok) {
      return [
        { key: "sections.settings", href: messageListHref() },
        {
          messageRow: {
            channel: route.channel,
            key: route.key,
            locale: route.locale,
          },
        },
      ];
    }
  }

  // A new WhatsApp template is written on a page of its own, under Settings:
  // Settings (back to the templates card) › New WhatsApp template.
  if (
    section === "settings" &&
    rest[0] === "whatsapp-templates" &&
    rest[1] === "new" &&
    rest.length === 2
  ) {
    return [
      { key: "sections.settings", href: whatsappTemplatesHref() },
      { key: "leaves.newWhatsAppTemplate" },
    ];
  }

  // The welcome windows are configured under Settings (the owner's decision of
  // 2026-11-28), as a table in their card with a page for each one. The bare
  // address only sends to the card: Settings (back to the card) › Welcome
  // window. A fixed word, so without this the generic leaf would print it as
  // it is.
  if (
    section === "settings" &&
    rest[0] === "welcome-window" &&
    rest.length === 1
  ) {
    return [
      { key: "sections.settings", href: welcomeWindowCardHref() },
      { key: "leaves.welcomeWindow" },
    ];
  }

  // A window's own page, and a new one's: Settings › Welcome window (back to
  // the card, where the table is) › New, or the window. A window's leaf is
  // generic while it is read; the shell then swaps in its name (the page sets
  // it as the dynamic label, as a coupon's page sets its code).
  if (
    section === "settings" &&
    rest[0] === "welcome-window" &&
    rest.length === 2 &&
    (rest[1] === NEW_WELCOME_WINDOW_SEGMENT || UUID_RE.test(rest[1]))
  ) {
    return [
      { key: "sections.settings", href: "/dashboard/settings" },
      { key: "leaves.welcomeWindow", href: welcomeWindowCardHref() },
      {
        key:
          rest[1] === NEW_WELCOME_WINDOW_SEGMENT
            ? "leaves.newWelcomeWindow"
            : "leaves.editWelcomeWindow",
      },
    ];
  }

  // A new coupon: Coupons (back to the list) › New coupon. The generic leaf
  // would read just "New", which on this screen does not say what is new.
  if (section === "coupons" && rest.length === 1 && rest[0] === "new") {
    return [
      { key: "sections.coupons", href: COUPONS_PATH },
      { key: "leaves.newCoupon" },
    ];
  }

  // A new gift card, the same way: Gift cards (back to the list) › New card;
  // and the choice of what can be given.
  if (
    section === "gifts" &&
    rest.length === 1 &&
    (rest[0] === "new" || rest[0] === "catalog")
  ) {
    return [
      { key: "sections.gifts", href: GIFTS_PATH },
      { key: rest[0] === "new" ? "leaves.newGift" : "leaves.giftCatalog" },
    ];
  }

  // A sub-list under a section — campaigns/segments — is its own crumb, so
  // the trail reads Campañas › Segmentos › <name> and not Campañas › <name>.
  const parents: Breadcrumb[] = [{ ...sectionCrumb, href: sectionHref }];
  let tail = rest;
  if (rest[0] && SUB_LISTS.has(rest[0])) {
    parents.push({
      key: LEAF_KEYS[rest[0]],
      href: `${sectionHref}/${rest[0]}`,
    });
    tail = rest.slice(1);
    if (tail.length === 0) {
      const own = parents.pop()!;
      return [...parents, { key: own.key }];
    }
  }

  const meaningful = tail.filter((s) => !UUID_RE.test(s));

  if (meaningful.length === 0) {
    return [...parents, { key: "leaves.edit" }];
  }

  const last = meaningful[meaningful.length - 1];
  return [...parents, crumb(LEAF_KEYS, last)];
}
