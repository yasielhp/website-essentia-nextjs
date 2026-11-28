import { isCouponLive } from "@/lib/coupons/rules";
import type { CouponRow } from "@/lib/coupons/types";
import { isMeaningfulDiscount, promoOff, type PromoReply } from "./response";
import type { PromoLocale, PromoModal } from "./schema";
import { isPromoUrl } from "./url";
import { promoVersionOf } from "./version";
import { promoShowsIn } from "./window";

/**
 * What the public route of the promotional window decides, as pure functions
 * over a SNAPSHOT of what the database says and a clock the caller hands over
 * (`public-load.ts` reads the snapshot, `app/api/promo-modal/route.ts` keeps it
 * and answers). Nothing here reads, writes or throws.
 *
 * THE SNAPSHOT IS WHAT IS KEPT, THE DECISION IS NOT. The route keeps the
 * setting and the coupon's own fields for a minute
 * (`PROMO_REVALIDATE_SECONDS`) under one cache tag, which saving the window and
 * creating, editing or switching a coupon all drop. The questions that depend
 * on the CLOCK and on the visitor's LANGUAGE (is it inside its dates, is that
 * language written, is the coupon in its dates) are asked of the snapshot on
 * every request, so a window that ends at midnight stops at midnight and not
 * when the cache next turns over, and both languages share one entry.
 *
 * WHAT MAKES A WINDOW SHOW, all of it:
 *
 *  1. it is switched on, inside its dates, and that language has a title and a
 *     button (`promoShowsIn`);
 *  2. and when it names a coupon: the coupon exists, is switched on and inside
 *     its dates (`isCouponLive`), still has uses left, and takes off something
 *     a visitor can be told about (`isMeaningfulDiscount`).
 *
 * A coupon that does not exist, is off, is early, is over or is used up means
 * NO window, never a window announcing it: nobody is told about a code that
 * will be refused. A window that names no coupon shows its text alone.
 *
 * WHO THE COUPON IS FOR is NOT judged here. A coupon for new clients, or for
 * one treatment, is announced all the same: it is judged at the payment step,
 * with her address and her booking in hand, and the window's own text says the
 * condition (design 2026-11-28, section 8).
 */

/**
 * How long a snapshot is kept in the data cache; the `Cache-Control` of the
 * answer repeats it. A minute, not five, because of what the CDN does with the
 * answer (below): a coupon that runs out, or a window switched off, must stop
 * being announced within a few minutes, not ten: the snapshot's minute and the
 * CDN's, plus up to one more minute while a stale snapshot is served once and
 * refreshed behind it (`unstable_cache` after its `revalidate`), and a coupon
 * that runs out because of a booking drops no tag at all, so the first visitor
 * after a quiet spell can still be told of it (the checkout refuses it).
 */
export const PROMO_REVALIDATE_SECONDS = 60;

/**
 * For an answer that came from a successful read, whether it says "show" or
 * "off": the browser keeps NOTHING (`max-age=0`, so every page view asks) and
 * the CDN keeps it for a minute, with no stale serving.
 *
 * Why so short: the CDN's copy is tied to nothing. Saving the window drops the
 * `promo-modal` tag, which empties the DATA cache (`unstable_cache`) and not
 * what the CDN already holds of this response, so the CDN's own lifetime is the
 * time a change takes to reach a visitor: up to a minute. The page of the
 * window says so to the administrator.
 */
export const PROMO_CACHE_CONTROL =
  "public, max-age=0, s-maxage=60, stale-while-revalidate=0";

/**
 * For an answer that came from a FAILURE: the CDN may keep "off" for fifteen
 * seconds, so a database that is down is asked about once per quarter minute
 * per language instead of once per page view, and the browser keeps nothing.
 * It never reaches the data cache (the snapshot function throws, and a throw
 * is not stored), so the first read after the database is back shows the
 * window to the next visitor the CDN lets through.
 */
export const PROMO_CACHE_CONTROL_FAILED = "public, max-age=0, s-maxage=15";

/** How long the route waits for the database before it answers "off". */
export const PROMO_LOAD_DEADLINE_MS = 4_000;

/** What the route needs of the coupon the window names, and nothing else. */
export type PromoCouponFacts = Pick<
  CouponRow,
  | "code"
  | "active"
  | "starts_at"
  | "ends_at"
  | "discount_type"
  | "discount_value"
  | "max_redemptions"
> & {
  /** Uses that still count (their booking is not cancelled); 0 when there is no limit to count against. */
  liveUses: number;
};

/**
 * What was read about the coupon:
 *  - `unread`: nothing asked (the window names none, or it is not in a state
 *    to show, so the table of coupons is not touched at all);
 *  - `missing`: asked, and no coupon has that code;
 *  - `found`: its facts.
 */
export type PromoCouponReading =
  | { kind: "unread" }
  | { kind: "missing" }
  | { kind: "found"; facts: PromoCouponFacts };

/** What is kept: JSON-safe, with no clock and no language in it. */
export type PromoSnapshot = {
  setting: PromoModal;
  coupon: PromoCouponReading;
};

/** Spanish when asked for, English for anything else (a missing or odd value too). */
export function parsePromoLocale(raw: string | null | undefined): PromoLocale {
  return raw === "es" ? "es" : "en";
}

/** Whether the coupon still has a use to give. A limit that is not a limit is not trusted. */
function hasUsesLeft(facts: PromoCouponFacts): boolean {
  const max = facts.max_redemptions;
  if (max === null) return true;
  if (!Number.isSafeInteger(max) || max <= 0) return false;
  return (
    Number.isSafeInteger(facts.liveUses) &&
    facts.liveUses >= 0 &&
    facts.liveUses < max
  );
}

/**
 * The answer for one visitor, at one instant. Fields are copied by name (never
 * spread) so nothing added to the setting or the coupon later can reach the
 * browser by accident.
 */
export function decidePublicPromo(
  snapshot: PromoSnapshot,
  locale: PromoLocale,
  now: Date,
): PromoReply {
  const { setting, coupon } = snapshot;
  if (!promoShowsIn(setting, locale, now)) return promoOff();

  let code: string | null = null;
  let discount: { type: "percent" | "fixed"; value: number } | null = null;
  if (setting.couponCode !== null) {
    if (coupon.kind !== "found") return promoOff();
    const facts = coupon.facts;
    if (facts.code !== setting.couponCode) return promoOff();
    if (!isCouponLive(facts, now)) return promoOff();
    if (!hasUsesLeft(facts)) return promoOff();
    if (!isMeaningfulDiscount(facts.discount_type, facts.discount_value)) {
      return promoOff();
    }
    code = facts.code;
    discount = {
      type: facts.discount_type,
      value: facts.discount_value,
    };
  }

  const text = setting.content[locale];
  // The button's address, in her language: none is `null` (the booking page).
  // A snapshot kept by an older build has no `url` at all, which is none; one
  // that is not an address `isPromoUrl` accepts (the setting's schema never
  // lets one in, so this is damage) means NO window, never a link to it.
  const url = text.url ?? "";
  if (!isPromoUrl(url)) return promoOff();
  return {
    show: true,
    version: promoVersionOf(setting, locale, discount),
    delayMs: setting.delaySeconds * 1000,
    code,
    discount,
    href: url === "" ? null : url,
    text: {
      eyebrow: text.eyebrow,
      title: text.title,
      body: text.body,
      button: text.button,
    },
  };
}

/** What the route sends back: the body and the `Cache-Control` that goes with it. */
export type PromoRouteAnswer = { body: PromoReply; cacheControl: string };

/** Resolves with `fallback` when `work` has not settled in `ms`; never leaves its timer running. */
async function within<T>(
  work: Promise<T>,
  ms: number,
  onTimeout: () => never,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          try {
            onTimeout();
          } catch (error) {
            reject(error);
          }
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The route's whole job, with the cache injected (`load` is the kept read: it
 * THROWS when the database cannot be read, so that whatever keeps it keeps
 * nothing, see `route.ts`). Never throws, never answers an error: a read that
 * fails, hangs or returns what is not a snapshot is `{ show: false }` with a
 * quarter minute of CDN cache (`PROMO_CACHE_CONTROL_FAILED`), so a blink is
 * never held for longer than that and never enters the data cache.
 */
export async function answerPromoRequest(input: {
  locale: string | null | undefined;
  load: () => Promise<PromoSnapshot>;
  now?: () => Date;
  deadlineMs?: number;
}): Promise<PromoRouteAnswer> {
  const locale = parsePromoLocale(input.locale);
  try {
    const snapshot = await within(
      Promise.resolve().then(input.load),
      input.deadlineMs ?? PROMO_LOAD_DEADLINE_MS,
      () => {
        throw new Error("the promotional window took too long to read");
      },
    );
    const body = decidePublicPromo(snapshot, locale, (input.now ?? newDate)());
    return { body, cacheControl: PROMO_CACHE_CONTROL };
  } catch (error) {
    console.error("[promo] the public window could not be answered:", error);
    return { body: promoOff(), cacheControl: PROMO_CACHE_CONTROL_FAILED };
  }
}

const newDate = () => new Date();

/**
 * The response with no `Set-Cookie`, whatever put one there. The answer is
 * public and cacheable and the route sets no cookie: a `Set-Cookie` on a
 * response a CDN may keep is a session handed to the next visitor. The proxy
 * does not run on this route (`proxy.ts`), so this is the second lock, not the
 * first.
 */
export function withoutCookies(response: Response): Response {
  // Rebuilt rather than edited: nothing in this folder may call `.delete(`
  // (the guard that holds the call tree to reads scans for it, and cannot tell
  // a header from a row).
  const kept = new Headers();
  response.headers.forEach((value, name) => {
    if (name.toLowerCase() !== "set-cookie") kept.append(name, value);
  });
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: kept,
  });
}
