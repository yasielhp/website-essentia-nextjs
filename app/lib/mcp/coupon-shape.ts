import type { EligibilityKey } from "@/lib/coupons/eligibility";
import { canaryDayOf } from "@/lib/coupons/form-state";
import { scopeLabel } from "@/lib/coupons/list-view";
import type {
  CouponUse,
  CouponUsesTotals,
  CouponView,
  ScopeNames,
} from "@/lib/coupons/read";
import { couponWarningOf } from "@/lib/promo/coupon-warning";
import {
  decidePromoWindow,
  decidePublicPromo,
  type PromoWindowEntry,
} from "@/lib/promo/public";
import type { PromoReply } from "@/lib/promo/response";
import {
  isPromoTextComplete,
  PROMO_LOCALES,
  type PromoLocale,
  type PromoModal,
} from "@/lib/promo/schema";
import { promoDatesState, promoShowsIn } from "@/lib/promo/window";
import type { PromoWindowSummary } from "@/lib/promo/windows";

/**
 * How coupons and the welcome windows are handed to an AI assistant. PURE:
 * the tools read (`tools/coupons.ts`) and these functions only say it, with the
 * clock handed over, so every word of the answer can be tested without a
 * database.
 *
 * The rules are NEVER re-derived here. Whether a coupon is on is the one
 * `couponWarningOf` (the dashboard's own, through `isCouponLive`: switched on,
 * inside its dates, both ends inclusive, then uses left); what a language of
 * a window shows is `decidePromoWindow`, the very function the public route
 * answers with for each window, over the row's id, and which window the site
 * shows is `decidePublicPromo`, the route's own choice; the labels of who and what come from
 * `describeEligibilityKey` and `scopeLabel`. What is new is only the SHAPE:
 * snake_case keys, money in euros (the rules and the database hold cents; the
 * conversion is made here, once, on the way out), the Canary calendar day
 * beside each instant, and names beside ids.
 *
 * Read only, like the tools. The uses carry customers' e-mail addresses and
 * so are only ever handed over by a tool the role table keeps for
 * administrators.
 */

/** Cents as euros, the one conversion on the way out. */
export const eurosOf = (cents: number): number => Math.round(cents) / 100;

export const COUPON_STATES = [
  "active",
  "inactive",
  "not_started",
  "expired",
  "exhausted",
] as const;
export type CouponState = (typeof COUPON_STATES)[number];

/**
 * Where a coupon stands now, the first of these that applies: switched off,
 * not started yet, over, used up; otherwise active. A coupon that is both
 * switched off and over is `inactive`, as the dashboard says it.
 */
export function couponState(
  coupon: Pick<CouponView, "active" | "startsAt" | "endsAt" | "usesLeft">,
  now: Date,
): CouponState {
  return couponWarningOf(coupon, now) ?? "active";
}

/** Who may use it, in the words an assistant reads. */
const WHO: Record<EligibilityKey, string> = {
  everyone: "everyone",
  new: "new_clients",
  newsletter: "newsletter",
  new_newsletter: "new_clients_and_newsletter",
  custom: "custom",
  segment: "segment",
  unreadable: "unreadable",
};

/** The names the shape prints beside ids. A name nobody holds stays absent. */
export type CouponLookups = {
  scope: ScopeNames;
  /** Saved segments of Campaigns, by id (lower case). */
  segments: Map<string, string>;
};

/** For a shape that prints no names (the window's coupon): nothing to look up. */
export const NO_NAMES: CouponLookups = {
  scope: { services: new Map(), tiers: new Map() },
  segments: new Map(),
};

export function shapeDiscount(
  coupon: Pick<CouponView, "discountType" | "discountValue">,
) {
  return coupon.discountType === "percent"
    ? { type: "percent" as const, percent: coupon.discountValue }
    : { type: "fixed" as const, amount_eur: eurosOf(coupon.discountValue) };
}

/** What a coupon applies to: everything, or the services and session types it names. */
export function shapeAppliesTo(
  coupon: Pick<CouponView, "serviceIds" | "tierIds">,
  names: ScopeNames,
) {
  const label = scopeLabel(coupon);
  return {
    everything: label.kind === "everything",
    services: coupon.serviceIds.map((id) => ({
      id,
      name: names.services.get(id) ?? null,
    })),
    treatments: coupon.tierIds.map((id) => {
      const tier = names.tiers.get(id.toLowerCase());
      return { id, name: tier?.label ?? null, service: tier?.service ?? null };
    }),
  };
}

/** One coupon as the list says it. */
export function shapeCoupon(
  coupon: CouponView,
  lookups: CouponLookups,
  now: Date,
) {
  const eligibility = coupon.eligibility;
  return {
    id: coupon.id,
    code: coupon.code,
    name: coupon.name,
    discount: shapeDiscount(coupon),
    applies_to: shapeAppliesTo(coupon, lookups.scope),
    who: WHO[coupon.eligibilityKey],
    segment:
      eligibility?.kind === "segment"
        ? {
            id: eligibility.segmentId,
            name: lookups.segments.get(eligibility.segmentId) ?? null,
          }
        : null,
    segment_missing: coupon.segmentMissing,
    starts_at: coupon.startsAt,
    ends_at: coupon.endsAt,
    starts_on: coupon.startsAt ? canaryDayOf(coupon.startsAt) || null : null,
    ends_on: coupon.endsAt ? canaryDayOf(coupon.endsAt) || null : null,
    max_redemptions: coupon.maxRedemptions,
    max_per_client: coupon.maxPerClient,
    uses: coupon.uses,
    uses_left: coupon.usesLeft,
    active: coupon.active,
    state: couponState(coupon, now),
  };
}

export function shapeTotals(totals: CouponUsesTotals) {
  return {
    uses: totals.uses,
    discount_eur: eurosOf(totals.discountCents),
    paid_eur: eurosOf(totals.paidCents),
  };
}

/** One coupon with what only the single read carries. */
export function shapeCouponDetail(
  coupon: CouponView,
  lookups: CouponLookups,
  now: Date,
  extra: { createdBy: string | null; totals: CouponUsesTotals },
) {
  const eligibility = coupon.eligibility;
  return {
    ...shapeCoupon(coupon, lookups, now),
    // What the conditions are, when the coupon is for clients who meet some
    // (the label alone says only "new clients" or "custom").
    conditions:
      eligibility?.kind === "conditions" ? eligibility.conditions : null,
    created_at: coupon.createdAt,
    updated_at: coupon.updatedAt,
    created_by: extra.createdBy,
    totals: shapeTotals(extra.totals),
  };
}

/** One use of a coupon: a photo of the moment the checkout opened. */
export function shapeUse(use: CouponUse) {
  return {
    id: use.id,
    booking_id: use.bookingId,
    email: use.email,
    code: use.code,
    list_eur: eurosOf(use.listCents),
    discount_eur: eurosOf(use.discountCents),
    final_eur: eurosOf(use.finalCents),
    used_at: use.createdAt,
    booking_status: use.bookingStatus,
    live: use.live,
  };
}

// ── The list's filter ───────────────────────────────────────────────────

export const COUPON_STATUS_FILTERS = [...COUPON_STATES, "all"] as const;
export type CouponStatusFilter = (typeof COUPON_STATUS_FILTERS)[number];

/** Lower case with the accents taken off, so "bienvenida" finds "Bienvenida". */
const plain = (text: string): string =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * The coupons of a status (by `couponState`, so "expired" is the same coupon
 * the list says is expired) whose code or internal name contains the search
 * text. Both are asked in memory after the whole list is read: the state
 * depends on the clock and the uses, which no query can filter on.
 */
export function filterCoupons(
  coupons: CouponView[],
  filter: { status?: CouponStatusFilter; search?: string },
  now: Date,
): CouponView[] {
  const status = filter.status ?? "all";
  const needle = plain(filter.search ?? "").trim();
  return coupons.filter(
    (coupon) =>
      (status === "all" || couponState(coupon, now) === status) &&
      (needle === "" ||
        plain(coupon.code).includes(needle) ||
        plain(coupon.name).includes(needle)),
  );
}

// ── The welcome windows ─────────────────────────────────────────────────

/** What the window's coupon is, once looked up. */
export type WindowCoupon =
  | { kind: "none" }
  | { kind: "missing"; code: string }
  | { kind: "found"; coupon: CouponView };

/**
 * One window as the windows' read hands it over (the list's summary; the tool
 * puts a single window's read into the same shape): its row's id, its name,
 * its version and the window, which is null when the row is not one the
 * schema accepts. `updatedAt` is "" when the row's version could not be read.
 * (This module never names the reads themselves: `coupons-mcp.test.ts` pins
 * who does.)
 */
export type WindowRead = PromoWindowSummary;

/**
 * What a window needs of its coupon to be judged the way the public route
 * judges it (`decidePromoWindow`). `id` is the row's, which the version
 * hashes: with it the version said here is the very one the route sends.
 */
export function windowEntryOf(
  id: string,
  setting: PromoModal,
  coupon: WindowCoupon,
): PromoWindowEntry {
  if (coupon.kind === "none") {
    return { id, setting, coupon: { kind: "unread" } };
  }
  if (coupon.kind === "missing") {
    return { id, setting, coupon: { kind: "missing" } };
  }
  const c = coupon.coupon;
  return {
    id,
    setting,
    coupon: {
      kind: "found",
      // The same eight facts the public loader reads, from the view's own
      // fields (`uses` counts as the loader counts: a use whose booking is not
      // cancelled).
      facts: {
        code: c.code,
        active: c.active,
        starts_at: c.startsAt,
        ends_at: c.endsAt,
        discount_type: c.discountType,
        discount_value: c.discountValue,
        max_redemptions: c.maxRedemptions,
        liveUses: c.uses,
      },
    },
  };
}

export const WINDOW_STATES = [
  "showing",
  "scheduled",
  "ended",
  "blocked",
  "off",
  "unreadable",
] as const;
export type WindowState = (typeof WINDOW_STATES)[number];

/**
 * Where a window stands now, the first of these that applies:
 *
 *  - `unreadable`: the row is not a window this site can read; it never shows;
 *  - `off`: switched off (whatever its dates or its coupon say);
 *  - `scheduled`: on, and its start has not come;
 *  - `ended`: on, and its end has passed;
 *  - `showing`: on, inside its dates, and the public route shows it in at
 *    least one language (`showsNow`);
 *  - `blocked`: on and inside its dates, but it shows in no language: neither
 *    is written (a title and a button), or the coupon it names would not work.
 *
 * The dates are `promoDatesState` (both ends inclusive) and `showsNow` is what
 * `decidePromoWindow` answers, so the word is the one the route acts on, never
 * a second reading of it. A window that is scheduled with a coupon that would
 * not work is still `scheduled`: its coupon's own warning says the rest.
 */
export function windowStateOf(
  setting: PromoModal | null,
  showsNow: boolean,
  now: Date,
): WindowState {
  if (setting === null) return "unreadable";
  if (setting.enabled !== true) return "off";
  const dates = promoDatesState(setting, now);
  if (dates === "not_started") return "scheduled";
  if (dates === "ended") return "ended";
  return showsNow ? "showing" : "blocked";
}

/** What the public route answers for this window alone, language by language. */
function repliesOf(
  entry: PromoWindowEntry,
  now: Date,
): Record<PromoLocale, PromoReply> {
  return {
    es: decidePromoWindow(entry, "es", now),
    en: decidePromoWindow(entry, "en", now),
  };
}

/**
 * Whether a window can be the one the site shows at `now` in some language
 * (switched on, inside its dates, that language written), before its coupon
 * is asked. Only those need their coupon read to find the one showing.
 */
export function windowOpenNow(setting: PromoModal | null, now: Date): boolean {
  return (
    setting !== null &&
    PROMO_LOCALES.some((locale) => promoShowsIn(setting, locale, now))
  );
}

/**
 * The window the public route shows at `now`, or null: for each language
 * (Spanish first), `decidePublicPromo` over these windows, the route's own
 * choice, and the window whose own answer is that very reply (the version
 * hashes the row's id, so it names one window). Nothing of the route's order
 * is restated here. Two windows that are on never share a moment (the table's
 * exclusion constraint), so the languages can only disagree if that rule were
 * ever broken; Spanish then wins.
 */
export function windowShowingNow(
  entries: readonly PromoWindowEntry[],
  now: Date,
): PromoWindowEntry | null {
  const snapshot = { windows: [...entries] };
  for (const locale of PROMO_LOCALES) {
    const reply = decidePublicPromo(snapshot, locale, now);
    if (!reply.show) continue;
    const shown = entries.find((entry) => {
      const own = decidePromoWindow(entry, locale, now);
      return own.show && own.version === reply.version;
    });
    if (shown) return shown;
  }
  return null;
}

/** What an assistant is told about a window, or the lack of one, in words. */
const UNREADABLE =
  "This welcome window is stored but it is not a window this site can read, so it never shows. Open it in Settings, Welcome window, and save it again.";
const NO_WINDOWS =
  "There is no welcome window: the site shows none. Windows are created in Settings, Welcome window.";
const NONE_SHOWING =
  "No welcome window shows on the site right now. list_welcome_windows gives every window with its state and why it does not show.";

/** A version as the answer gives it: null when the row's could not be read. */
const versionOf = (read: WindowRead): string | null =>
  read.updatedAt === "" ? null : read.updatedAt;

/** A window's dates, as instants and as Canary days, both ends inclusive. */
function datesOf(setting: PromoModal) {
  return {
    starts_at: setting.startsAt,
    ends_at: setting.endsAt,
    starts_on: setting.startsAt ? canaryDayOf(setting.startsAt) || null : null,
    ends_on: setting.endsAt ? canaryDayOf(setting.endsAt) || null : null,
  };
}

/**
 * One window as saved, and what the public route would do with it right now.
 *
 * Two cases: the row cannot be read (the site never shows it, and its texts
 * are not guessed at: only its id, its name, its version and a note), and the
 * window itself. For the window, `shows_now` and `version` of each language
 * are what `decidePromoWindow` answers at `now`, over the row's id, the same
 * function and the same version the route sends: the window is on, inside its
 * dates, the language is written and the coupon it names, if any, works.
 * `version` is null while the language is not showing, because the public
 * reply carries none then. The coupon's own `state` is reported whether or not
 * the window is on: a window being prepared still names it. `state` and the
 * window's `shows_now` are the list's (`shapeWindowListItem`).
 *
 * `name` is the team's and never reaches a visitor; the tools that hand it
 * over are the administrator's (`TOOL_ACCESS`).
 */
export function shapeWelcomeWindow(
  read: WindowRead,
  coupon: WindowCoupon,
  now: Date,
) {
  const { window: setting } = read;
  if (setting === null) {
    return {
      id: read.id,
      name: read.name,
      unreadable: true,
      updated_at: versionOf(read),
      state: "unreadable" as const,
      shows_now: false,
      note: UNREADABLE,
      as_of: now.toISOString(),
    };
  }
  const replies = repliesOf(windowEntryOf(read.id, setting, coupon), now);
  const showsNow = PROMO_LOCALES.some((locale) => replies[locale].show);
  const languages = Object.fromEntries(
    PROMO_LOCALES.map((locale: PromoLocale) => {
      const text = setting.content[locale];
      const reply = replies[locale];
      return [
        locale,
        {
          complete: isPromoTextComplete(text),
          shows_now: reply.show,
          version: reply.show ? reply.version : null,
          eyebrow: text.eyebrow,
          title: text.title,
          body: text.body,
          button: text.button,
          // Empty is the booking page of the visitor's language. A window that
          // asks for an address leads nowhere.
          url:
            setting.content.kind === "capture" || text.url === ""
              ? null
              : text.url,
          // The two lines only a window that asks for an address has.
          ...(setting.content.kind === "capture"
            ? {
                top_line: text.topLine ?? "",
                fineprint: text.fineprint ?? "",
              }
            : {}),
        },
      ];
    }),
  ) as Record<PromoLocale, unknown>;

  return {
    id: read.id,
    name: setting.name,
    unreadable: false,
    updated_at: versionOf(read),
    enabled: setting.enabled,
    // `button` (it shows the coupon's code and leads to booking) or `capture`
    // (it asks for an address and e-mails the code: the code is NOT in the
    // window and not in what the site answers).
    kind: setting.content.kind ?? "button",
    delay_seconds: setting.delaySeconds,
    ...datesOf(setting),
    dates_state: promoDatesState(setting, now),
    state: windowStateOf(setting, showsNow, now),
    shows_now: showsNow,
    coupon: shapeWindowCoupon(coupon, now),
    languages,
    as_of: now.toISOString(),
  };
}

/**
 * One window as the list says it: what it is (name, switch, dates, the coupon
 * it names and whether that coupon would work) and where it stands
 * (`state`, `shows_now`), by the same rules as `shapeWelcomeWindow`, without
 * the texts. A row that cannot be read has the same keys, empty: its state
 * says why.
 */
export function shapeWindowListItem(
  read: WindowRead,
  coupon: WindowCoupon,
  now: Date,
) {
  const { window: setting } = read;
  if (setting === null) {
    return {
      id: read.id,
      name: read.name,
      enabled: null,
      kind: null,
      starts_at: null,
      ends_at: null,
      starts_on: null,
      ends_on: null,
      dates_state: null,
      complete_languages: [] as PromoLocale[],
      coupon_code: null,
      coupon: null,
      state: "unreadable" as const,
      shows_now: false,
      updated_at: versionOf(read),
    };
  }
  const replies = repliesOf(windowEntryOf(read.id, setting, coupon), now);
  const showsNow = PROMO_LOCALES.some((locale) => replies[locale].show);
  return {
    id: read.id,
    name: setting.name,
    enabled: setting.enabled,
    kind: setting.content.kind ?? "button",
    ...datesOf(setting),
    dates_state: promoDatesState(setting, now),
    complete_languages: PROMO_LOCALES.filter((locale) =>
      isPromoTextComplete(setting.content[locale]),
    ),
    coupon_code: setting.couponCode,
    coupon: shapeWindowCoupon(coupon, now),
    state: windowStateOf(setting, showsNow, now),
    shows_now: showsNow,
    updated_at: versionOf(read),
  };
}

/**
 * The windows whose name contains the search text, accents and case ignored,
 * in the order given (the read's: newest first). Asked in memory: there are a
 * handful of windows, and the name is the only thing searched.
 */
export function filterWindows(
  windows: readonly WindowRead[],
  search: string | undefined,
): WindowRead[] {
  const needle = plain(search ?? "").trim();
  return windows.filter(
    (window) => needle === "" || plain(window.name).includes(needle),
  );
}

/**
 * What `get_welcome_window` says, asked for the window that shows now, when
 * none does: that, and nothing made up. `windows` is how many there are, which
 * only picks the sentence.
 */
export function shapeNoWindowShowing(windows: number, now: Date) {
  return {
    shows_now: false,
    note: windows === 0 ? NO_WINDOWS : NONE_SHOWING,
    as_of: now.toISOString(),
  };
}

/** The coupon a window names, and whether it would work (the page's own warning). */
function shapeWindowCoupon(coupon: WindowCoupon, now: Date) {
  if (coupon.kind === "none") return null;
  if (coupon.kind === "missing") {
    return {
      code: coupon.code,
      found: false,
      id: null,
      name: null,
      discount: null,
      state: null,
      uses_left: null,
      warning: "missing" as const,
    };
  }
  // The window's coupon is said by its own state and discount, not by what it
  // applies to or who it is for, so no name is looked up.
  const shaped = shapeCoupon(coupon.coupon, NO_NAMES, now);
  return {
    code: shaped.code,
    found: true,
    id: shaped.id,
    name: shaped.name,
    discount: shaped.discount,
    state: shaped.state,
    uses_left: shaped.uses_left,
    // The same word as `state`, nothing when it works.
    warning: shaped.state === "active" ? null : shaped.state,
  };
}
