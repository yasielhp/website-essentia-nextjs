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
import { PROMO_SETTING_KEY } from "@/lib/promo/constants";
import { decidePromoWindow, type PromoWindowEntry } from "@/lib/promo/public";
import {
  isPromoTextComplete,
  PROMO_LOCALES,
  type PromoLocale,
  type PromoModal,
} from "@/lib/promo/schema";
import { promoDatesState } from "@/lib/promo/window";

/**
 * How coupons and the welcome window are handed to an AI assistant. PURE: the
 * tools read (`tools/coupons.ts`) and these functions only say it, with the
 * clock handed over, so every word of the answer can be tested without a
 * database.
 *
 * The rules are NEVER re-derived here. Whether a coupon is on is the one
 * `couponWarningOf` (the dashboard's own, through `isCouponLive`: switched on,
 * inside its dates, both ends inclusive, then uses left); what a language of
 * the window shows is `decidePromoWindow`, the very function the public route
 * answers with for each window; the labels of who and what come from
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

// ── The welcome window ──────────────────────────────────────────────────

/** What the window's coupon is, once looked up. */
export type WindowCoupon =
  | { kind: "none" }
  | { kind: "missing"; code: string }
  | { kind: "found"; coupon: CouponView };

/**
 * What a window needs of its coupon to be judged the way the public route
 * judges it (`decidePromoWindow`). `id` is the window's, which its version
 * hashes; the window of `app_settings` this tool still reads has no row id,
 * so it goes by its key until the tool reads the table's windows.
 */
export function promoSnapshotOf(
  setting: PromoModal,
  coupon: WindowCoupon,
  id: string = PROMO_SETTING_KEY,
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

/** What an assistant is told while there is no window to describe. */
const NEVER_SAVED =
  "The welcome window has never been saved: the site shows none. It is set up in Settings, Welcome window.";
const UNREADABLE =
  "A welcome window is stored but it is not a window this site can read, so the site shows none. Open Settings, Welcome window, and save it again.";

export type WindowRead = {
  setting: PromoModal;
  /** The row's version; null when there is no row yet. */
  updatedAt: string | null;
  /** A row exists but is not a window. */
  unreadable: boolean;
};

/**
 * The window as saved, and what the public route would do with it right now.
 *
 * Three cases: never saved (`saved: false`), saved but unreadable (the site
 * shows none, and the texts are not guessed at), and the window itself. For
 * the last, `shows_now` and `version` are what `decidePromoWindow` answers for
 * each language at `now` (the same function the route uses, over the same
 * snapshot): the window is on, inside its dates, the language is written and
 * the coupon it names, if any, works. `version` is null while the language is
 * not showing, because the public reply carries none then. The coupon's own
 * `state` is reported whether or not the window is on: a window being prepared
 * still names it.
 */
export function shapeWelcomeWindow(
  read: WindowRead,
  coupon: WindowCoupon,
  lookups: CouponLookups,
  now: Date,
) {
  if (read.updatedAt === null) {
    return {
      saved: false,
      unreadable: false,
      updated_at: null,
      note: NEVER_SAVED,
    };
  }
  if (read.unreadable) {
    return {
      saved: true,
      unreadable: true,
      updated_at: read.updatedAt,
      note: UNREADABLE,
    };
  }
  const { setting } = read;
  const snapshot = promoSnapshotOf(setting, coupon);
  const languages = Object.fromEntries(
    PROMO_LOCALES.map((locale: PromoLocale) => {
      const text = setting.content[locale];
      const reply = decidePromoWindow(snapshot, locale, now);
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
          // Empty is the booking page of the visitor's language.
          url: text.url === "" ? null : text.url,
        },
      ];
    }),
  ) as Record<PromoLocale, unknown>;

  return {
    saved: true,
    unreadable: false,
    updated_at: read.updatedAt,
    enabled: setting.enabled,
    delay_seconds: setting.delaySeconds,
    starts_at: setting.startsAt,
    ends_at: setting.endsAt,
    starts_on: setting.startsAt ? canaryDayOf(setting.startsAt) || null : null,
    ends_on: setting.endsAt ? canaryDayOf(setting.endsAt) || null : null,
    dates_state: promoDatesState(setting, now),
    coupon: shapeWindowCoupon(coupon, lookups, now),
    languages,
    as_of: now.toISOString(),
  };
}

/** The coupon a window names, and whether it would work (the page's own warning). */
function shapeWindowCoupon(
  coupon: WindowCoupon,
  lookups: CouponLookups,
  now: Date,
) {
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
  const shaped = shapeCoupon(coupon.coupon, lookups, now);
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
