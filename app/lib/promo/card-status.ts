import { discountLabel, type DiscountLabel } from "@/lib/coupons/list-view";
import type { CouponListReply } from "@/lib/coupons/read";
import { couponsKnownFrom } from "./coupons-known";
import { loadPromo, type PromoLoad } from "./editor-load";
import { formFromSetting } from "./form-state";
import {
  blocksShowing,
  warningsOf,
  type CouponsKnown,
  type PromoWarning,
} from "./form-warnings";
import {
  isPromoTextComplete,
  PROMO_LOCALES,
  type PromoLocale,
  type PromoModal,
} from "./schema";

/**
 * What the window's CARD in Settings says about it, decided apart from the
 * component that draws it: whether it is on, in which languages it can be shown,
 * which coupon it announces and whether that coupon would work, or that the
 * status could not be read.
 *
 * It reuses what the window's own page uses and derives nothing a second time:
 * the read and its failure rule (`loadPromo`: a read that did not work is a
 * FAILURE, never an empty "off", which a person would take for the real
 * state), the completeness of a language (`isPromoTextComplete`), and the
 * page's warnings (`warningsOf`, which asks `couponWarningOf` and
 * `promoDatesState`).
 *
 * A window that is OFF says only that it is off: a coupon that would not work,
 * or dates that have passed, change nothing for a window nobody sees, so none
 * of that is said (and the coupons are not even read). A window that is ON but
 * cannot be seen now (no language is complete, its coupon would not work, its
 * dates say so) is `blocked`, and the card draws an amber pill, not a green one.
 *
 * Only the warnings that a person cannot read off the card's own preview are
 * kept: a coupon that does not exist or would not work, and dates that say
 * the window is not showing. "A language is missing" and "nothing would show"
 * are the preview's language switch (a marked language, a placeholder title),
 * and "no coupon" is a preview with no chip.
 *
 * The card draws the window as a visitor will see it (the page's own preview),
 * so the status carries the saved texts, the delay and what the coupon takes
 * off. The coupons are read whenever the window names one, on or off: without
 * them the chip of the preview could not say the discount. A window that is
 * off still says nothing ABOUT the coupon (no warning, nothing unchecked).
 */

/** The warnings the card repeats; the page says all of them. */
const CARD_WARNINGS: ReadonlySet<PromoWarning["kind"]> = new Set([
  "couponUnknown",
  "couponProblem",
  "notStarted",
  "ended",
]);

export type WelcomeCardStatus =
  | { kind: "failed" }
  | {
      kind: "ready";
      enabled: boolean;
      /** There is no row yet: the window was never set up. */
      neverSaved: boolean;
      /** A row exists but is not a window: the site shows none. */
      unreadable: boolean;
      /** The languages that have a title and a button, so can be shown. */
      complete: PromoLocale[];
      couponCode: string | null;
      /** False when the window names a coupon and the coupons could not be read: nothing is said of it. */
      couponChecked: boolean;
      warnings: PromoWarning[];
      /** On, but nobody would see it now. */
      blocked: boolean;
      /** The saved texts of each language, as the preview draws them. */
      content: PromoModal["content"];
      delaySeconds: number;
      /** What the coupon takes off, when the coupons were read and hold it; else null. */
      discount: DiscountLabel | null;
    };

export function cardStatusOf(
  load: PromoLoad,
  coupons: CouponsKnown,
  now: Date,
): WelcomeCardStatus {
  if (load.kind === "failed") return { kind: "failed" };
  const { setting } = load;
  const complete = PROMO_LOCALES.filter((locale) =>
    isPromoTextComplete(setting.content[locale]),
  );
  // A window that is off says only that it is off.
  const warnings = setting.enabled
    ? warningsOf(formFromSetting(setting), coupons, now).filter((warning) =>
        CARD_WARNINGS.has(warning.kind),
      )
    : [];
  const named =
    setting.couponCode === null || coupons.status !== "ready"
      ? undefined
      : coupons.coupons.find((c) => c.code === setting.couponCode);
  return {
    kind: "ready",
    enabled: setting.enabled,
    neverSaved: load.updatedAt === null,
    unreadable: load.unreadable,
    complete,
    couponCode: setting.couponCode,
    couponChecked:
      !setting.enabled ||
      setting.couponCode === null ||
      coupons.status === "ready",
    warnings,
    blocked:
      setting.enabled &&
      (complete.length === 0 || load.unreadable || blocksShowing(warnings)),
    content: setting.content,
    delaySeconds: setting.delaySeconds,
    discount: named === undefined ? null : discountLabel(named),
  };
}

/** What the card asks of the server; both are the administrator's own actions. */
export type WelcomeCardDeps = {
  /** `getPromoModal(token)`. */
  readSetting: () => Promise<unknown>;
  /** `listCoupons(token)`. */
  listCoupons: () => Promise<unknown>;
  now: () => Date;
};

/**
 * Reads the setting and, ONLY when it names a coupon, the coupons (one read of
 * every coupon and its uses: not paid for by a window that names none; read
 * for a window that is off too, for the discount its preview shows), and
 * decides what the card says. Never rejects: whatever goes wrong with the
 * setting is `failed`, and whatever goes wrong with the coupons is "could not
 * be checked", never "the coupon is fine".
 */
export async function loadWelcomeStatus(
  deps: WelcomeCardDeps,
): Promise<WelcomeCardStatus> {
  try {
    const load = await loadPromo(deps.readSetting);
    if (load.kind === "failed") return { kind: "failed" };
    let coupons: CouponsKnown = { status: "ready", coupons: [] };
    // The coupons are read only for a window that names one.
    if (load.setting.couponCode !== null) {
      try {
        coupons = couponsKnownFrom(
          (await deps.listCoupons()) as CouponListReply,
        );
      } catch {
        coupons = { status: "failed" };
      }
    }
    return cardStatusOf(load, coupons, deps.now());
  } catch {
    return { kind: "failed" };
  }
}
