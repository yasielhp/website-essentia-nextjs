import {
  isPromoTextComplete,
  type PromoLocale,
  type PromoModal,
} from "./schema";

/**
 * When the promotional window may be shown, as pure questions over the setting
 * and a clock the caller hands over. The public route and the dashboard ask the
 * same functions, so what the page says ("it shows from the 1st") is what the
 * site does.
 *
 * Both ends are inclusive, as a coupon's are (`isCouponLive`): a window that
 * ends at 23:59:59.999 of its last Canary day still shows AT that instant. A
 * missing date is open on that side. A date that cannot be read (the schema
 * never lets one into a stored setting, so this is a hand-edited row) closes
 * the window rather than opening it: an empty bound must never be what turns a
 * broken setting into a window that never ends.
 *
 * Nothing here looks at the coupon: whether the one the window announces still
 * works is the public route's own question (and `coupon-warning.ts`'s, for the
 * page).
 */

export type PromoDatesState = "open" | "not_started" | "ended";

const instant = (value: string | null): number | null =>
  value === null ? null : Date.parse(value);

export function promoDatesState(
  setting: Pick<PromoModal, "startsAt" | "endsAt">,
  now: Date,
): PromoDatesState {
  const at = now instanceof Date ? now.getTime() : Number.NaN;
  if (!Number.isFinite(at)) return "ended";
  const start = instant(setting.startsAt);
  const end = instant(setting.endsAt);
  if (start !== null && Number.isNaN(start)) return "ended";
  if (end !== null && Number.isNaN(end)) return "ended";
  if (start !== null && at < start) return "not_started";
  if (end !== null && at > end) return "ended";
  return "open";
}

/**
 * Whether the window may be shown to a visitor who reads this language: it is
 * switched on, inside its dates, and that language is written (a title and a
 * button). The coupon is not judged here.
 */
export function promoShowsIn(
  setting: PromoModal,
  locale: PromoLocale,
  now: Date,
): boolean {
  return (
    setting.enabled === true &&
    promoDatesState(setting, now) === "open" &&
    isPromoTextComplete(setting.content[locale])
  );
}
