import { laterOf } from "@/lib/coupons/form-outcome";
import type { PromoCouponWarning } from "./coupon-warning";
import type { PromoErrorKey, PromoSubmitOutcome } from "./form-submit";
import type { PromoFormErrors, PromoFormState } from "./form-state";
import type { PromoField } from "./schema";

/**
 * What the page of the promotional window SHOWS and how each thing that
 * happens changes it, as a pure reducer (the coupon form's `form-outcome.ts`,
 * for a page that has one setting and no creation): the page presses buttons
 * and dispatches events, and every decision (what a save's answer does to the
 * errors, the banner, the baseline and the version the next save will name) is
 * here, where a test can run it.
 *
 * The rules that matter:
 *
 *  - STATE IS UPDATED FROM THE STATE THAT IS THERE, never from the one the
 *    handler captured when the save began: a save lands on the instants that
 *    were kept and on the baseline, and nothing else of what is on screen.
 *  - THE VERSION ONLY MOVES FORWARD. `expectedAt` is what the next save tells
 *    the server it was shown (null: there was none, and the save is a first
 *    one); an answer older than the one held never sets it back.
 *  - A SAVE THAT GOT NO ANSWER MAY BE TRIED AGAIN. Unlike the creation of a
 *    coupon, nothing can be written twice here: the version the form names is
 *    refused as `stale` if the first try landed, and the page then reloads.
 *  - AFTER A STALE ANSWER THERE IS NOTHING TO SAVE: the setting changed under
 *    the form, saving again would only be refused again, so Save stays off
 *    until the page is reloaded.
 */

/** Why a banner asks for the page to be looked at again. */
export type PromoBanner = "maybe" | "stale";

export type PromoUi = {
  /** The baseline: what "unsaved" is measured from. */
  initial: PromoFormState;
  /** What is on screen. */
  state: PromoFormState;
  errors: PromoFormErrors;
  notice: PromoErrorKey | null;
  banner: PromoBanner | null;
  submitting: boolean;
  /** The page is being left or reloaded on purpose: nothing unsaved is worth asking about. */
  leaving: boolean;
  /** The `updatedAt` of the window as this form was last shown it; null when it has none. */
  expectedAt: string | null;
  /** What the server found wrong with the coupon the last time it saved. */
  serverWarning: PromoCouponWarning | null;
};

export function initialUi(
  initial: PromoFormState,
  expectedAt: string | null,
): PromoUi {
  return {
    initial,
    state: initial,
    errors: {},
    notice: null,
    banner: null,
    submitting: false,
    leaving: false,
    expectedAt,
    serverWarning: null,
  };
}

export type PromoEvent =
  /** Something was typed or picked; its own errors go. */
  | {
      type: "edit";
      patch: Partial<PromoFormState>;
      clears?: PromoField[];
    }
  | { type: "submit" }
  | {
      type: "outcome";
      outcome: PromoSubmitOutcome;
      /** The form as it was sent: the baseline when the save lands. */
      submitted: PromoFormState;
      /** The instants that were sent, which are the ones written. */
      bounds: { startsAt: string | null; endsAt: string | null };
    }
  /** The page is about to be left or reloaded on purpose. */
  | { type: "leave" };

/** Whether Save may be pressed: not while a save runs, not after the setting changed under the form. */
export function canSave(ui: PromoUi): boolean {
  return !ui.submitting && ui.banner !== "stale";
}

export function reduce(ui: PromoUi, event: PromoEvent): PromoUi {
  switch (event.type) {
    case "edit": {
      const errors = { ...ui.errors };
      for (const field of event.clears ?? []) delete errors[field];
      return {
        ...ui,
        state: { ...ui.state, ...event.patch },
        errors,
        notice: null,
        // The server's word was about the coupon that was saved: a different
        // one (or none) is no longer what it spoke of.
        serverWarning:
          event.patch.couponCode !== undefined &&
          event.patch.couponCode !== ui.initial.couponCode
            ? null
            : ui.serverWarning,
      };
    }

    case "submit":
      if (!canSave(ui)) return ui;
      return { ...ui, notice: null, banner: null, submitting: true };

    case "leave":
      return { ...ui, leaving: true };

    case "outcome": {
      const { outcome } = event;
      switch (outcome.kind) {
        case "blocked":
          return { ...ui, errors: outcome.errors, submitting: false };

        case "refused":
          return {
            ...ui,
            errors: outcome.errors,
            notice: outcome.notice,
            submitting: false,
          };

        case "maybe":
          return { ...ui, banner: "maybe", submitting: false };

        case "stale":
          return { ...ui, banner: "stale", submitting: false };

        case "saved": {
          // What was sent is the new baseline, and the instants kept are the
          // ones written; the live state is taken from what is there NOW and
          // gets only those instants.
          const written = {
            originalStartsAt: event.bounds.startsAt,
            originalEndsAt: event.bounds.endsAt,
          };
          return {
            ...ui,
            errors: {},
            notice: null,
            banner: null,
            state: { ...ui.state, ...written },
            initial: { ...event.submitted, ...written },
            expectedAt: laterOf(ui.expectedAt, outcome.updatedAt),
            serverWarning: outcome.couponWarning,
            submitting: false,
          };
        }
      }
    }
  }
}
