import type { CouponFormState, FormErrors } from "./form-state";
import type { ErrorKey, SubmitOutcome } from "./form-submit";
import type { CouponField } from "./input";

/**
 * What the coupon form SHOWS and how each thing that happens changes it, as a
 * pure reducer: the page presses buttons and dispatches events, and every
 * decision (what a save's answer does to the errors, the banner, the baseline
 * and the version the next edit will name) is here, where a test can run it.
 *
 * The rules that matter, each of which was a bug waiting in a handler written
 * over stale closures:
 *
 *  - STATE IS UPDATED FROM THE STATE THAT IS THERE, never from the one the
 *    handler captured when the save began. A save lands on `code` and the
 *    instants that were kept; it never writes `active` (the switch's own),
 *    which may have moved meanwhile.
 *  - THE VERSION ONLY MOVES FORWARD. `expectedAt` is what the next edit tells
 *    the server it was shown; an answer that is older than the one held (a
 *    switch and a save landing out of order) never sets it back, and an answer
 *    with no `updatedAt` turns the guard off for the next edit instead of
 *    keeping a version that is now old.
 *  - A SAVE AND A SWITCH NEVER OVERLAP. Each disables the other while it runs
 *    (`canSave`, and the switch's own `disabled`), so neither can answer into a
 *    form the other is rewriting.
 *  - A CREATION THAT GOT NO ANSWER IS NOT TRIED AGAIN FROM THIS FORM. It may
 *    have written the coupon, and a second try could write another one (or hit
 *    its own code), so the form stops offering Save and sends her to the list.
 */

/** Why a banner asks for the page, or the list, to be looked at again. */
export type Banner = "maybe" | "stale";

export type FormUi = {
  /** The baseline: what "unsaved" is measured from. */
  initial: CouponFormState;
  /** What is on screen. */
  state: CouponFormState;
  errors: FormErrors;
  notice: ErrorKey | null;
  banner: Banner | null;
  /** A creation of this form got no answer. */
  createMaybe: boolean;
  submitting: boolean;
  /** The state switch is saving. */
  switching: boolean;
  /** The page is being left on purpose: nothing unsaved is worth asking about. */
  leaving: boolean;
  /** The `updatedAt` of the coupon as this form was last shown it. */
  expectedAt: string | null;
};

export function initialUi(
  initial: CouponFormState,
  expectedAt: string | null,
): FormUi {
  return {
    initial,
    state: initial,
    errors: {},
    notice: null,
    banner: null,
    createMaybe: false,
    submitting: false,
    switching: false,
    leaving: false,
    expectedAt,
  };
}

export type FormEvent =
  /** Something was typed or picked; its own errors go. */
  | {
      type: "edit";
      patch: Partial<CouponFormState>;
      clears?: CouponField[];
    }
  /** A step was judged before it was closed: these are its errors, or none. */
  | { type: "judged"; errors: FormErrors }
  | { type: "submit" }
  | {
      type: "outcome";
      outcome: SubmitOutcome;
      /** The save was a creation. */
      creating: boolean;
      /** The form as it was sent: the baseline when the save lands. */
      submitted: CouponFormState;
      /** The instants that were sent, which are the ones written. */
      bounds: { startsAt: string | null; endsAt: string | null };
    }
  | { type: "switching"; busy: boolean }
  | { type: "switched"; active: boolean; updatedAt: string | null }
  /** The page is about to be left or reloaded on purpose. */
  | { type: "leave" };

/**
 * The later of two versions of a coupon, both ISO instants. Compared as dates
 * (not as text) so a different precision cannot misorder them. Nothing held
 * takes whatever is new; nothing new is nothing (the caller turns the guard
 * off, see below).
 */
export function laterOf(held: string | null, next: string): string {
  if (held === null) return next;
  const a = Date.parse(held);
  const b = Date.parse(next);
  if (Number.isNaN(a)) return next;
  if (Number.isNaN(b)) return held;
  return b >= a ? next : held;
}

/** The version the next edit names after a write that answered `updatedAt`. */
function versionAfter(held: string | null, updatedAt: string | null) {
  return updatedAt === null ? null : laterOf(held, updatedAt);
}

/**
 * Whether Save may be pressed: not while a save or a switch is running, not
 * after the coupon changed under the form (saving again would only be refused
 * again), and not after a creation whose answer is unknown.
 */
export function canSave(ui: FormUi): boolean {
  return (
    !ui.submitting && !ui.switching && ui.banner !== "stale" && !ui.createMaybe
  );
}

export function reduce(ui: FormUi, event: FormEvent): FormUi {
  switch (event.type) {
    case "edit": {
      const errors = { ...ui.errors };
      for (const field of event.clears ?? []) delete errors[field];
      return {
        ...ui,
        state: { ...ui.state, ...event.patch },
        errors,
        notice: null,
      };
    }

    case "judged":
      return { ...ui, errors: event.errors };

    case "submit":
      if (!canSave(ui)) return ui;
      return { ...ui, notice: null, banner: null, submitting: true };

    case "switching":
      return { ...ui, switching: event.busy };

    case "switched":
      return {
        ...ui,
        initial: { ...ui.initial, active: event.active },
        state: { ...ui.state, active: event.active },
        expectedAt: versionAfter(ui.expectedAt, event.updatedAt),
      };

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
          return {
            ...ui,
            banner: "maybe",
            createMaybe: ui.createMaybe || event.creating,
            submitting: false,
          };

        case "stale":
          return { ...ui, banner: "stale", submitting: false };

        case "saved": {
          if (event.creating) {
            // Leaving for the list: nothing is unsaved any more, and the
            // button stays busy until the page is gone.
            return { ...ui, errors: {}, leaving: true };
          }
          // An edit stays: what was sent is the new baseline, and the instants
          // kept are the ones written. The live state is taken from what is
          // there NOW and gets only the code the server stored and those
          // instants; `active` is never written from here.
          const written = {
            code: outcome.code,
            originalStartsAt: event.bounds.startsAt,
            originalEndsAt: event.bounds.endsAt,
          };
          return {
            ...ui,
            errors: {},
            state: { ...ui.state, ...written },
            initial: {
              ...event.submitted,
              ...written,
              active: ui.initial.active,
            },
            expectedAt: versionAfter(ui.expectedAt, outcome.updatedAt),
            submitting: false,
          };
        }
      }
    }
  }
}

/**
 * Which "discard your changes?" question is open. There is ONE modal for two
 * ways of asking it: Cancel pressed with unsaved changes, and a link or a
 * navigation the unsaved-changes guard stopped (`pendingLink`, where she was
 * going). Both at once never draw two: the link wins (it is the more specific
 * request, and answering it settles Cancel's too). Null is no question.
 */
export function discardQuestion(
  cancelAsked: boolean,
  pendingLink: string | null,
): "link" | "cancel" | null {
  if (pendingLink !== null) return "link";
  return cancelAsked ? "cancel" : null;
}
