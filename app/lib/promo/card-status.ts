import { canaryDayOf } from "@/lib/coupons/form-state";
import { discountLabel, type DiscountLabel } from "@/lib/coupons/list-view";
import type { CouponListReply } from "@/lib/coupons/read";
import { couponsKnownFrom } from "./coupons-known";
import type { PromoClash } from "./form-submit";
import { formFromSetting } from "./form-state";
import { warningsOf, type CouponsKnown } from "./form-warnings";
import {
  isCaptureWithoutCoupon,
  isPromoTextComplete,
  parsePromoModal,
  PROMO_LOCALES,
  type PromoLocale,
  type PromoModal,
} from "./schema";
import { promoDatesState } from "./window";
import { parsePromoWindowId, type PromoWindowSummary } from "./windows";

/**
 * What the windows' CARD in Settings says about them, decided apart from the
 * component that draws it: one row per window with its state, its Canary
 * dates and its coupon, which one is showing on the website now (the card
 * draws its preview), what a press of a row's switch means, or that the list
 * could not be read.
 *
 * It reuses what each window's own page uses and derives nothing a second
 * time: the completeness of a language (`isPromoTextComplete`), the dates
 * (`promoDatesState`, the public route's own question) and the coupon's
 * warnings (`warningsOf`, which asks `couponWarningOf`).
 *
 * The state of a row, the first that applies:
 *
 *  - `unreadable`: the row is not a window the schema accepts (the site skips
 *    it); there is nothing to judge, and no switch to press;
 *  - `off`: switched off. Nothing else is said of it: a coupon that would not
 *    work, or dates that have passed, change nothing for a window nobody sees;
 *  - `scheduled` / `ended`: on, but its dates say not yet, or no more;
 *  - `blocked`: on and inside its dates, but nobody would see it: no language
 *    has a title and a button, it asks for an address and names no coupon,
 *    or its coupon does not exist or would not work (the amber "on, but not
 *    showing");
 *  - `showing`: on, inside its dates, a language to show it in and a coupon
 *    (if it names one) that works: what a visitor sees now (green).
 *
 * The coupons are read only when some window names one (one read of every
 * coupon and its uses, which a list of windows without coupons should not pay
 * for). A list of coupons that could not be read is "could not be checked",
 * never "the coupon is fine" nor "it is not": the row's state is then judged
 * without the coupon and says so (`couponChecked`), as the card did when it
 * held one window.
 *
 * A list that could not be read is a FAILURE, never an empty table: "no
 * windows" would read as the website showing none.
 */

export type WelcomeRowState =
  "showing" | "scheduled" | "ended" | "blocked" | "off" | "unreadable";

/** One window as the card's table shows it. */
export type WelcomeRow = {
  id: string;
  name: string;
  state: WelcomeRowState;
  /** Its switch as saved; null for a row that cannot be read (no switch to press). */
  enabled: boolean | null;
  /** Its first and last Canary days (`YYYY-MM-DD`); null on a side it has none. */
  startsOn: string | null;
  endsOn: string | null;
  couponCode: string | null;
  /**
   * False when a window that is on names a coupon and the coupons could not be
   * read: its state then says nothing about the coupon, and the card says so.
   */
  couponChecked: boolean;
  /** The window as saved, for the preview; null for a row that cannot be read. */
  window: PromoModal | null;
  /** The languages that have a title and a button, so can be shown. */
  complete: PromoLocale[];
  /** What the coupon takes off, when the coupons were read and hold it; else null. */
  discount: DiscountLabel | null;
};

/** What the card read: the windows, the coupons they name, and when. */
export type WelcomeCardData = {
  windows: PromoWindowSummary[];
  coupons: CouponsKnown;
  /** The moment the answers arrived: every row is judged at it. */
  at: Date;
};

export type WelcomeCardList = {
  rows: WelcomeRow[];
  /** The window a visitor sees now (its preview is drawn under the table); null when none. */
  showing: WelcomeRow | null;
  /** Some window that is on names a coupon that could not be checked. */
  couponsUnchecked: boolean;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The list the server answered (`listPromoWindows`), checked rather than
 * trusted, or null when it is not one: an answer that failed, or is not the
 * shape the server sends, is a failure, never an empty list. A window the
 * schema refuses is listed as unreadable (`window: null`), as the server
 * lists it.
 */
export function windowsFrom(reply: unknown): PromoWindowSummary[] | null {
  if (!isObject(reply) || reply.ok !== true) return null;
  if (!Array.isArray(reply.windows)) return null;
  const out: PromoWindowSummary[] = [];
  for (const item of reply.windows as unknown[]) {
    if (!isObject(item)) return null;
    const id = parsePromoWindowId(item.id);
    if (id === null) return null;
    if (typeof item.name !== "string" || typeof item.updatedAt !== "string") {
      return null;
    }
    out.push({
      id,
      name: item.name,
      updatedAt: item.updatedAt,
      window: item.window === null ? null : parsePromoModal(item.window),
    });
  }
  return out;
}

function stateOf(
  window: PromoModal,
  complete: PromoLocale[],
  coupons: CouponsKnown,
  now: Date,
): WelcomeRowState {
  if (!window.enabled) return "off";
  const dates = promoDatesState(window, now);
  if (dates === "not_started") return "scheduled";
  if (dates === "ended") return "ended";
  if (complete.length === 0) return "blocked";
  // A window that asks for an address and has no coupon would collect
  // addresses with no code to send them: the site does not show it. Such a
  // row still READS (the stored schema does not judge it), so it lands here,
  // with its switch, and can be switched off; the switch never turns one on.
  if (isCaptureWithoutCoupon(window)) return "blocked";
  const coupon = warningsOf(formFromSetting(window), coupons, now).some(
    (warning) =>
      warning.kind === "couponUnknown" || warning.kind === "couponProblem",
  );
  return coupon ? "blocked" : "showing";
}

/** One row of the table, judged at `now`. */
export function rowOf(
  summary: PromoWindowSummary,
  coupons: CouponsKnown,
  now: Date,
): WelcomeRow {
  const { window } = summary;
  const name = summary.name.trim();
  if (window === null) {
    return {
      id: summary.id,
      name,
      state: "unreadable",
      enabled: null,
      startsOn: null,
      endsOn: null,
      couponCode: null,
      couponChecked: true,
      window: null,
      complete: [],
      discount: null,
    };
  }
  const complete = PROMO_LOCALES.filter((locale) =>
    isPromoTextComplete(window.content[locale]),
  );
  const named =
    window.couponCode === null || coupons.status !== "ready"
      ? undefined
      : coupons.coupons.find((c) => c.code === window.couponCode);
  return {
    id: summary.id,
    name: window.name.trim() || name,
    state: stateOf(window, complete, coupons, now),
    enabled: window.enabled,
    startsOn: canaryDayOf(window.startsAt) || null,
    endsOn: canaryDayOf(window.endsAt) || null,
    couponCode: window.couponCode,
    couponChecked:
      !window.enabled ||
      window.couponCode === null ||
      coupons.status === "ready",
    window,
    complete,
    discount: named === undefined ? null : discountLabel(named),
  };
}

/** A start as milliseconds; an open one is the earliest. */
const startOf = (row: WelcomeRow): number => {
  const at = row.window?.startsAt ? Date.parse(row.window.startsAt) : NaN;
  return Number.isNaN(at) ? -Infinity : at;
};

/**
 * The table and the window showing now. Two windows that are on can never
 * share a moment (the save refuses it, and so does the database), so at most
 * one row is `showing`; if a hand-edited table ever held two, the one with the
 * latest start is the one the public route serves first, and so the one drawn.
 */
export function cardListOf(data: WelcomeCardData): WelcomeCardList {
  const rows = data.windows.map((summary) =>
    rowOf(summary, data.coupons, data.at),
  );
  const showing =
    rows
      .filter((row) => row.state === "showing")
      .sort((a, b) => startOf(b) - startOf(a))[0] ?? null;
  return {
    rows,
    showing,
    couponsUnchecked: rows.some((row) => !row.couponChecked),
  };
}

/**
 * The data with one window's switch moved, after a switch that LANDED: the
 * table says so at once, while the list is read again behind it.
 */
export function withEnabled(
  data: WelcomeCardData,
  id: string,
  enabled: boolean,
): WelcomeCardData {
  return {
    ...data,
    windows: data.windows.map((summary) =>
      summary.id === id && summary.window !== null
        ? { ...summary, window: { ...summary.window, enabled } }
        : summary,
    ),
  };
}

/** What the card asks of the server; both are the administrator's own actions. */
export type WelcomeCardDeps = {
  /** `listPromoWindows(token)`. */
  listWindows: () => Promise<unknown>;
  /** `listCoupons(token)`. */
  listCoupons: () => Promise<unknown>;
  now: () => Date;
};

/**
 * Reads the windows and, ONLY when one of them names a coupon, the coupons.
 * Never rejects: whatever goes wrong with the windows is a failure (null),
 * and whatever goes wrong with the coupons is "could not be checked", never
 * "the coupon is fine". The clock is asked at the end, so the rows are judged
 * at the moment the answers arrived.
 */
export async function loadWelcomeData(
  deps: WelcomeCardDeps,
): Promise<WelcomeCardData | null> {
  try {
    const windows = windowsFrom(await deps.listWindows());
    if (windows === null) return null;
    let coupons: CouponsKnown = { status: "ready", coupons: [] };
    if (windows.some((summary) => summary.window?.couponCode != null)) {
      try {
        coupons = couponsKnownFrom(
          (await deps.listCoupons()) as CouponListReply,
        );
      } catch {
        coupons = { status: "failed" };
      }
    }
    const at = deps.now();
    if (!(at instanceof Date) || Number.isNaN(at.getTime())) return null;
    return { windows, coupons, at };
  } catch {
    return null;
  }
}

/**
 * The keys of `dashboard.settings.welcomeWindow.card.switchErrors`: why a
 * row's switch did not move, said next to the table with the row's name (and
 * the other window's, for an overlap the server could name).
 */
export const WELCOME_SWITCH_ERROR_KEYS = [
  "overlaps",
  "overlapsWith",
  "unknownCoupon",
  "couponRequired",
  "notFound",
  "forbidden",
  "failed",
  "timeout",
  "generic",
] as const;
export type WelcomeSwitchErrorKey = (typeof WELCOME_SWITCH_ERROR_KEYS)[number];

export type WelcomeSwitchOutcome =
  /** It landed: the table shows it at once and the list is read again. */
  | { kind: "done" }
  /**
   * It did not move (or may not have): the switch stays where it was, the
   * reason is said, and `reread` says whether the list must be read again (a
   * window that is gone, an answer that never came).
   */
  | {
      kind: "refused";
      problem: WelcomeSwitchErrorKey;
      clash: PromoClash | null;
      reread: boolean;
    };

/**
 * What the answer of `setPromoWindowEnabled` means for the card. `undefined`
 * is a call that threw (the network, a session that lapsed): like a timeout,
 * the switch may or may not have moved, so the list is read again.
 */
export function switchOutcome(reply: unknown): WelcomeSwitchOutcome {
  if (isObject(reply) && reply.ok === true) return { kind: "done" };
  const refused = (
    problem: WelcomeSwitchErrorKey,
    reread = false,
    clash: PromoClash | null = null,
  ): WelcomeSwitchOutcome => ({ kind: "refused", problem, clash, reread });
  if (!isObject(reply)) return refused("timeout", true);
  switch (reply.error) {
    case "overlaps": {
      const other = reply.overlapsWith as Partial<PromoClash> | undefined;
      return typeof other?.id === "string" &&
        typeof other.name === "string" &&
        other.name.trim() !== ""
        ? refused("overlapsWith", false, {
            id: other.id,
            name: other.name.trim(),
          })
        : refused("overlaps");
    }
    case "unknown_coupon":
      return refused("unknownCoupon");
    // The save's own refusal of a window that asks for an address and names
    // no coupon: the switch never turns one on.
    case "invalid":
      return refused(
        reply.field === "couponCode" ? "couponRequired" : "generic",
      );
    case "not_found":
      return refused("notFound", true);
    case "timeout":
      return refused("timeout", true);
    case "forbidden":
    case "failed":
      return refused(reply.error);
    default:
      return refused("generic");
  }
}
