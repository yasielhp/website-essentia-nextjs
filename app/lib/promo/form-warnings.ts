import { couponWarningOf, type PromoCouponWarning } from "./coupon-warning";
import { inputFromForm, type PromoFormState } from "./form-state";
import {
  incompletePromoLocales,
  isPromoTextComplete,
  PROMO_LOCALES,
  PROMO_TEXT_KEYS,
  type PromoLocale,
} from "./schema";
import { promoDatesState } from "./window";
import type { CouponView } from "@/lib/coupons/read";

/**
 * What the page says about the window as it is WRITTEN, before and after
 * saving: things that are not errors (the form saves them) but that an
 * administrator would want to know before the day. Pure: the page hands over
 * the form, the coupons it has read and the clock.
 *
 * A warning is never a refusal. A window can be saved half written, switched
 * off, naming a coupon that is not on yet: that is how it is prepared. What a
 * warning says is what would happen if it were left like that.
 *
 *  - `couponUnknown`: the code names no coupon the list holds (renamed since,
 *    or never existed): the site shows no window for it;
 *  - `couponProblem`: the coupon exists but would not work now (`reason`);
 *  - `languageIncomplete`: a language has no title or no button, so visitors
 *    who read it are shown no window (one language may be left out on
 *    purpose: the warning only says so);
 *  - `nothingToShow`: it is switched on and no language is complete, so
 *    nobody would see anything;
 *  - `notStarted` / `ended`: it is switched on and its dates say it is not
 *    showing now (not yet, or no more).
 */

export type PromoWarning =
  | { kind: "couponUnknown"; code: string }
  | { kind: "couponProblem"; code: string; reason: PromoCouponWarning }
  | { kind: "languageIncomplete"; locales: PromoLocale[] }
  | { kind: "nothingToShow" }
  | { kind: "notStarted" }
  | { kind: "ended" };

/** What the page knows of the coupons: still reading, could not read, or the list. */
export type CouponsKnown =
  | { status: "loading" }
  | { status: "failed" }
  | {
      status: "ready";
      coupons: Pick<
        CouponView,
        | "code"
        | "active"
        | "startsAt"
        | "endsAt"
        | "usesLeft"
        | "discountType"
        | "discountValue"
      >[];
    };

export function warningsOf(
  state: PromoFormState,
  coupons: CouponsKnown,
  now: Date,
  /**
   * What the server said of the coupon when it last saved (`couponWarning`):
   * read at that moment, so fresher than a list the page read when it opened.
   * It counts only for the coupon that was saved and only when the list says
   * nothing against it.
   */
  serverWarning: PromoCouponWarning | null = null,
): PromoWarning[] {
  const out: PromoWarning[] = [];
  const code = state.couponCode.trim().toUpperCase();

  if (code !== "") {
    if (coupons.status === "ready") {
      const found = coupons.coupons.find((c) => c.code === code);
      if (!found) {
        out.push({ kind: "couponUnknown", code });
      } else {
        const reason = couponWarningOf(found, now) ?? serverWarning;
        if (reason) out.push({ kind: "couponProblem", code, reason });
      }
    } else if (serverWarning) {
      out.push({ kind: "couponProblem", code, reason: serverWarning });
    }
  }

  const incomplete = incompletePromoLocales(state.content);
  const complete = PROMO_LOCALES.filter((l) =>
    isPromoTextComplete(state.content[l]),
  );
  if (incomplete.length > 0 && complete.length > 0) {
    out.push({ kind: "languageIncomplete", locales: incomplete });
  }

  if (state.enabled) {
    // No coupon is not a warning: it is how a window that only announces is
    // made, and the coupon section already says what its button does then.
    if (complete.length === 0) out.push({ kind: "nothingToShow" });

    // The dates it would be saved with; none to judge while the form is wrong.
    const built = inputFromForm(state);
    if (built.ok) {
      const dates = promoDatesState(
        {
          startsAt: built.input.startsAt ?? null,
          endsAt: built.input.endsAt ?? null,
        },
        now,
      );
      if (dates === "not_started") out.push({ kind: "notStarted" });
      if (dates === "ended") out.push({ kind: "ended" });
    }
  }
  return out;
}

/** The warnings that mean a window that is on does NOT show now. */
const BLOCKING: ReadonlySet<PromoWarning["kind"]> = new Set([
  "couponUnknown",
  "couponProblem",
  "nothingToShow",
  "notStarted",
  "ended",
]);

/**
 * Whether the warnings say that a window which is switched on cannot be seen
 * by anybody now: its coupon is not there or would not work, no language is
 * complete, or its dates say it is not showing. One language missing is not
 * that (the other still shows). It is what the amber "on, but not showing" pill
 * says, so a green "On" is never drawn over a window nobody sees.
 */
export function blocksShowing(warnings: PromoWarning[]): boolean {
  return warnings.some((warning) => BLOCKING.has(warning.kind));
}

/**
 * The languages the switch over the texts marks with a dot: the ones that
 * cannot be shown yet AND that somebody has started, or that matter (the
 * window is on, or the other language is written). A page nobody has typed on
 * marks nothing.
 */
export function markedIncomplete(state: PromoFormState): PromoLocale[] {
  const incomplete = incompletePromoLocales(state.content);
  const someComplete = incomplete.length < PROMO_LOCALES.length;
  return incomplete.filter(
    (locale) =>
      state.enabled ||
      someComplete ||
      PROMO_TEXT_KEYS.some((key) => state.content[locale][key].trim() !== ""),
  );
}
