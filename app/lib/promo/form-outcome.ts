import { laterOf } from "@/lib/coupons/form-outcome";
import type { PromoCouponWarning } from "./coupon-warning";
import type {
  PromoClash,
  PromoDeleteErrorKey,
  PromoDeleteOutcome,
  PromoErrorKey,
  PromoSubmitOutcome,
} from "./form-submit";
import type { PromoFormErrors, PromoFormState } from "./form-state";
import type { PromoField } from "./schema";

/**
 * What the page of a welcome window SHOWS and how each thing that happens
 * changes it, as a pure reducer (the coupon form's `form-outcome.ts`, for a
 * page that creates a window, edits one and deletes one): the page presses
 * buttons and dispatches events, and every decision (what a save's answer does
 * to the errors, the banner, the baseline, the window and the version the next
 * save will name) is here, where a test can run it.
 *
 * The rules that matter:
 *
 *  - STATE IS UPDATED FROM THE STATE THAT IS THERE, never from the one the
 *    handler captured when the save began: a save lands on the instants that
 *    were kept and on the baseline, and nothing else of what is on screen.
 *  - THE VERSION ONLY MOVES FORWARD. `expectedAt` is what the next save tells
 *    the server it was shown; an answer older than the one held never sets it
 *    back.
 *  - A CREATION IS MADE ONCE. Once it lands, the page holds the new window's
 *    id (`windowId`) and leaves for its address with Save still busy, so a
 *    second press cannot create a second window, and if it somehow could it
 *    would be an EDIT of the one just made. A creation that got NO answer is
 *    not tried again from this form (`createMaybe`): it may have written the
 *    window, and a second try could write another, so Save stays off and the
 *    banner sends her to the list.
 *  - AN EDIT THAT GOT NO ANSWER MAY BE TRIED AGAIN: the version it names is
 *    refused as `stale` if the first try landed, and the page then reloads.
 *  - AFTER A STALE ANSWER THERE IS NOTHING TO SAVE: the window changed under
 *    the form, saving again would only be refused again, so Save stays off
 *    until the page is reloaded.
 *  - A SAVE, A DELETE AND THE SWITCH NEVER OVERLAP: each is off while another
 *    runs.
 *  - THE SWITCH SAVES AT ONCE and moves nothing but itself: what is typed stays
 *    typed, and the version it wrote is the one the next save names, so that
 *    save is not refused for a change this same page made.
 */

/** Why a banner asks for the page, or the list, to be looked at again. */
export type PromoBanner = "maybe" | "stale";

/** The question "delete this window?": whether it is asked, running, and why it failed. */
export type PromoDeletion = {
  asked: boolean;
  busy: boolean;
  problem: PromoDeleteErrorKey | null;
};

export type PromoUi = {
  /** The baseline: what "unsaved" is measured from. */
  initial: PromoFormState;
  /** What is on screen. */
  state: PromoFormState;
  errors: PromoFormErrors;
  notice: PromoErrorKey | null;
  /** The window an overlap refusal named, said in the notice. */
  clash: PromoClash | null;
  banner: PromoBanner | null;
  /** A creation of this form got no answer: it may exist, so nothing more is created from here. */
  createMaybe: boolean;
  submitting: boolean;
  /** The switch of the window's state is saving. */
  switching: boolean;
  /** The page is being left or reloaded on purpose: nothing unsaved is worth asking about. */
  leaving: boolean;
  /** The window this page edits; null until it has been created. */
  windowId: string | null;
  /** The `updatedAt` of the window as this form was last shown it; null when it has none. */
  expectedAt: string | null;
  /** What the server found wrong with the coupon the last time it saved. */
  serverWarning: PromoCouponWarning | null;
  deletion: PromoDeletion;
};

const NO_DELETION: PromoDeletion = { asked: false, busy: false, problem: null };

export function initialUi(
  initial: PromoFormState,
  expectedAt: string | null,
  windowId: string | null = null,
): PromoUi {
  return {
    initial,
    state: initial,
    errors: {},
    notice: null,
    clash: null,
    banner: null,
    createMaybe: false,
    submitting: false,
    switching: false,
    leaving: false,
    windowId,
    expectedAt,
    serverWarning: null,
    deletion: NO_DELETION,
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
  /** «Eliminar» was pressed: the question opens. */
  | { type: "deleteAsk" }
  /** The question was answered "no" (or dismissed). */
  | { type: "deleteCancel" }
  /** The question was answered "yes": the delete runs. */
  | { type: "deleteStart" }
  | { type: "deleteOutcome"; outcome: PromoDeleteOutcome }
  /** The state switch was pressed: it saves at once. */
  | { type: "switchStart" }
  /** It landed: the window is as `enabled` says, at that version. */
  | { type: "switched"; enabled: boolean; updatedAt: string | null }
  /** It did not move, or its answer never came. */
  | { type: "switchFailed" }
  /** The page is about to be left or reloaded on purpose. */
  | { type: "leave" };

/**
 * Whether Save may be pressed: not while a save, a delete or the switch runs, not after
 * the window changed under the form, and not after a creation whose answer is
 * unknown.
 */
export function canSave(ui: PromoUi): boolean {
  return (
    !ui.submitting &&
    !ui.switching &&
    !ui.deletion.busy &&
    ui.banner !== "stale" &&
    !ui.createMaybe
  );
}

/**
 * Whether «Eliminar» and the state switch may be pressed: only on a window that
 * exists, and not while a save, a delete or the switch runs.
 */
export function canDelete(ui: PromoUi): boolean {
  return (
    ui.windowId !== null &&
    !ui.submitting &&
    !ui.switching &&
    !ui.deletion.busy &&
    !ui.leaving
  );
}

/** What moves the window's span or its switch: an overlap refusal was about them. */
const CLASH_FIELDS = ["enabled", "startsOn", "endsOn"] as const;

/** The errors without the marks of an overlap (a date that is wrong for another reason keeps its own). */
function withoutClash(errors: PromoFormErrors): PromoFormErrors {
  const kept = { ...errors };
  for (const field of ["startsAt", "endsAt"] as const) {
    if (kept[field] === "overlaps") delete kept[field];
  }
  return kept;
}

export function reduce(ui: PromoUi, event: PromoEvent): PromoUi {
  switch (event.type) {
    case "edit": {
      // An overlap is about the dates AND the switch: changing either is
      // answering it, so its marks go.
      const errors = CLASH_FIELDS.some((key) => key in event.patch)
        ? withoutClash(ui.errors)
        : { ...ui.errors };
      for (const field of event.clears ?? []) delete errors[field];
      return {
        ...ui,
        state: { ...ui.state, ...event.patch },
        errors,
        notice: null,
        clash: null,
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
      return {
        ...ui,
        notice: null,
        clash: null,
        banner: null,
        submitting: true,
      };

    case "switchStart":
      if (!canDelete(ui)) return ui;
      return { ...ui, switching: true };

    case "switchFailed":
      return { ...ui, switching: false };

    case "switched": {
      const clashed = ui.notice === "overlaps";
      return {
        ...ui,
        switching: false,
        initial: { ...ui.initial, enabled: event.enabled },
        state: { ...ui.state, enabled: event.enabled },
        errors: withoutClash(ui.errors),
        notice: clashed ? null : ui.notice,
        clash: clashed ? null : ui.clash,
        expectedAt:
          event.updatedAt === null
            ? ui.expectedAt
            : laterOf(ui.expectedAt, event.updatedAt),
      };
    }

    case "leave":
      return { ...ui, leaving: true };

    case "deleteAsk":
      if (!canDelete(ui)) return ui;
      return { ...ui, deletion: { asked: true, busy: false, problem: null } };

    case "deleteCancel":
      // A delete in flight cannot be dismissed halfway.
      if (ui.deletion.busy) return ui;
      return { ...ui, deletion: NO_DELETION };

    case "deleteStart":
      if (!ui.deletion.asked || ui.deletion.busy || ui.submitting) return ui;
      return { ...ui, deletion: { asked: true, busy: true, problem: null } };

    case "deleteOutcome":
      if (event.outcome.kind === "deleted") {
        // Leaving for the list: nothing is unsaved any more, and the question
        // stays busy until the page is gone.
        return {
          ...ui,
          leaving: true,
          deletion: { asked: true, busy: true, problem: null },
        };
      }
      return {
        ...ui,
        deletion: { asked: true, busy: false, problem: event.outcome.problem },
      };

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
            clash: outcome.clash,
            submitting: false,
          };

        case "maybe":
          return {
            ...ui,
            banner: "maybe",
            // A creation is told by the page having no window yet.
            createMaybe: ui.createMaybe || ui.windowId === null,
            submitting: false,
          };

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
          const landed: PromoUi = {
            ...ui,
            errors: {},
            notice: null,
            clash: null,
            banner: null,
            state: { ...ui.state, ...written },
            initial: { ...event.submitted, ...written },
            windowId: outcome.id,
            expectedAt:
              ui.windowId === null
                ? outcome.updatedAt
                : laterOf(ui.expectedAt, outcome.updatedAt),
            serverWarning: outcome.couponWarning,
            submitting: false,
          };
          // A creation leaves for the new window's own page, Save still busy
          // until it is gone: what is left of this one can only be an edit of
          // that window, never a second creation.
          return outcome.created
            ? { ...landed, submitting: true, leaving: true }
            : landed;
        }
      }
    }
  }
}
