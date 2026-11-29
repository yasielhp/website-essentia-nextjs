import type { PromoCouponWarning } from "./coupon-warning";
import {
  inputFromForm,
  type PromoFormErrors,
  type PromoFormState,
  type PromoValidationKey,
} from "./form-state";
import type { PromoField } from "./schema";
import type { PromoWindowDeleteReply, PromoWindowSaveReply } from "./save";

/**
 * What the page of a window does with a save and with a delete, as plain
 * functions over injected actions: the screen presses the button, and
 * everything that DECIDES (create or edit, what is sent, what each answer
 * means, where each refusal is shown) is here, so a test can run the real
 * decisions with a fake action in the place of the server.
 *
 * `import type` only from `save.ts`: its code is server-only (the admin
 * client), and a type import is erased.
 */

/** The error keys the actions answer with, that no field can show. */
type SaveError = Extract<PromoWindowSaveReply, { ok: false }>["error"];

/** The window a save of the page clashed with, when the server could name it. */
export type PromoClash = { id: string; name: string };

/**
 * The keys of `dashboard.settings.welcomeWindow.errors`: a refusal that has no
 * field to sit under, said as a notice. A tuple so a test can hold each one to
 * a text in both languages.
 */
export const PROMO_ERROR_KEYS = [
  "forbidden",
  "invalid",
  "stale",
  "failed",
  "timeout",
  "generic",
  "notFound",
  "overlaps",
] as const;
export type PromoErrorKey = (typeof PROMO_ERROR_KEYS)[number];

/**
 * What each key a SAVE can answer with becomes: a notice, an error under one
 * field, or (an overlap) both: the dates are marked and the notice names the
 * other window. `satisfies Record<…>` makes a new key in `save.ts` a compile
 * error here until it is placed.
 */
export const PROMO_SAVE_ERRORS = {
  forbidden: { notice: "forbidden" },
  invalid: { notice: "invalid" },
  stale: { notice: "stale" },
  failed: { notice: "failed" },
  timeout: { notice: "timeout" },
  // The window was deleted since the page opened (an edit only).
  not_found: { notice: "notFound" },
  unknown_coupon: { field: "couponCode", message: "unknownCoupon" },
  // It would be on at a moment another window that is on covers: the dates
  // are what clash, so both are marked, and the notice says with which one.
  overlaps: {
    notice: "overlaps",
    fields: ["startsAt", "endsAt"],
    message: "overlaps",
  },
} as const satisfies Record<
  SaveError,
  | { notice: PromoErrorKey }
  | { field: PromoField; message: PromoValidationKey }
  | {
      notice: PromoErrorKey;
      fields: readonly PromoField[];
      message: PromoValidationKey;
    }
>;

/**
 * The fields the page draws an error line for. A refusal that names any other
 * (the switch) would sit under nothing, so it is said as a notice instead.
 */
const DRAWN_FIELDS: ReadonlySet<PromoField> = new Set<PromoField>([
  "name",
  "couponCode",
  "delaySeconds",
  "startsAt",
  "endsAt",
  "content.es.eyebrow",
  "content.es.title",
  "content.es.body",
  "content.es.button",
  "content.es.url",
  "content.en.eyebrow",
  "content.en.title",
  "content.en.body",
  "content.en.button",
  "content.en.url",
]);

/** A save action as the page calls it: `createPromoWindow` or `updatePromoWindow`. */
export type PromoSaveAction = (
  token: string | null,
  input: unknown,
) => Promise<PromoWindowSaveReply>;

/** `deletePromoWindow`, as the page calls it. */
export type PromoDeleteAction = (
  token: string | null,
  input: unknown,
) => Promise<PromoWindowDeleteReply>;

export type PromoSubmitOutcome =
  /** Something the form can see is wrong: nothing was sent. */
  | { kind: "blocked"; errors: PromoFormErrors }
  /**
   * Written. `id` is the window's (a new one's, after a creation: the page
   * then moves to its address); `updatedAt` is what the next save of it must
   * say it was shown; `couponWarning` is what the server found wrong with the
   * coupon at that moment, if anything.
   */
  | {
      kind: "saved";
      created: boolean;
      id: string;
      updatedAt: string;
      couponWarning: PromoCouponWarning | null;
    }
  /**
   * The server did not answer in time, or the call broke on the way: the
   * window may or may not have been written. For an EDIT saving again is safe
   * (the version it names is refused as stale if the first one landed); for a
   * CREATION it is not (a second try could make a second window), which the
   * reducer holds to (`createMaybe`).
   */
  | { kind: "maybe" }
  /** The window changed since the page opened: nothing was written. The screen offers to reload. */
  | { kind: "stale" }
  /**
   * Refused: `errors` go under their fields, `notice` (when there is one) is
   * said on its own, and `clash` is the window an overlap is with, when the
   * server named it.
   */
  | {
      kind: "refused";
      errors: PromoFormErrors;
      notice: PromoErrorKey | null;
      clash: PromoClash | null;
    };

export type PromoSubmitArgs = {
  state: PromoFormState;
  token: string | null;
  /**
   * What the save is: a CREATION (no id yet, and nothing to guard: the form
   * alone is sent, as `createPromoWindow` takes it), or an EDIT of window `id`,
   * which ALWAYS sends the version the page was shown (`expectedUpdatedAt`):
   * the server writes only if the window is still that version.
   */
  target:
    | { kind: "create"; save: PromoSaveAction }
    | {
        kind: "update";
        save: PromoSaveAction;
        id: string;
        expectedUpdatedAt: string | null;
      };
};

/**
 * What the page hands `submitPromo`, assembled in ONE place the page does not
 * decide in: the form as it was when Save was pressed, the window the page
 * holds (`PromoUi.windowId`: null until it exists, the new id once a creation
 * landed, so a second press can never create a second window) with the version
 * it holds (`PromoUi.expectedAt`), and the session's token, which is always
 * passed (null for an anonymous browser: the server then answers `forbidden`).
 */
export function submitRequest(
  submitted: PromoFormState,
  held: { windowId: string | null; expectedAt: string | null },
  token: string | null,
  actions: { create: PromoSaveAction; update: PromoSaveAction },
): PromoSubmitArgs {
  return {
    state: submitted,
    token,
    target:
      held.windowId === null
        ? { kind: "create", save: actions.create }
        : {
            kind: "update",
            save: actions.update,
            id: held.windowId,
            // Never left out: the server would read a missing key as invalid.
            expectedUpdatedAt: held.expectedAt ?? null,
          },
  };
}

/** A clash the server named, kept only when it names something a person can read. */
function clashOf(reply: { overlapsWith?: unknown }): PromoClash | null {
  const other = reply.overlapsWith as Partial<PromoClash> | undefined;
  if (!other || typeof other.id !== "string") return null;
  if (typeof other.name !== "string" || other.name.trim() === "") return null;
  return { id: other.id, name: other.name.trim() };
}

export async function submitPromo(
  args: PromoSubmitArgs,
): Promise<PromoSubmitOutcome> {
  const built = inputFromForm(args.state);
  if (!built.ok) return { kind: "blocked", errors: built.errors };

  const { target } = args;
  const input =
    target.kind === "create"
      ? built.input
      : {
          id: target.id,
          expectedUpdatedAt: target.expectedUpdatedAt,
          ...built.input,
        };

  let reply: PromoWindowSaveReply;
  try {
    reply = await target.save(args.token, input);
  } catch {
    // A rejected call: the write may have landed before the connection broke.
    return { kind: "maybe" };
  }

  if (reply?.ok === true) {
    return {
      kind: "saved",
      created: target.kind === "create",
      id: reply.id,
      updatedAt: reply.updatedAt,
      couponWarning: reply.couponWarning ?? null,
    };
  }
  if (reply?.error === "timeout") return { kind: "maybe" };
  if (reply?.error === "stale") return { kind: "stale" };

  const rule = (
    PROMO_SAVE_ERRORS as Record<string, (typeof PROMO_SAVE_ERRORS)[SaveError]>
  )[reply?.error ?? ""];
  // A key this build does not know (a newer server), or no answer at all: the
  // generic notice.
  if (!rule) {
    return { kind: "refused", errors: {}, notice: "generic", clash: null };
  }
  if ("fields" in rule) {
    const errors: PromoFormErrors = {};
    for (const field of rule.fields) errors[field] = rule.message;
    return {
      kind: "refused",
      errors,
      notice: rule.notice,
      clash: clashOf(reply),
    };
  }
  if ("field" in rule) {
    return {
      kind: "refused",
      errors: { [rule.field]: rule.message },
      notice: null,
      clash: null,
    };
  }
  // `invalid` that names its field sits under it; one that does not is a notice.
  if (
    reply.error === "invalid" &&
    reply.field &&
    DRAWN_FIELDS.has(reply.field)
  ) {
    return {
      kind: "refused",
      errors: { [reply.field]: "invalidField" },
      notice: null,
      clash: null,
    };
  }
  return { kind: "refused", errors: {}, notice: rule.notice, clash: null };
}

/**
 * The keys of `dashboard.settings.welcomeWindow.delete.errors`: why a delete
 * did not happen, said inside its question. A tuple so a test can hold each to
 * a text in both languages.
 */
export const PROMO_DELETE_ERROR_KEYS = [
  "forbidden",
  "failed",
  "maybe",
  "generic",
] as const;
export type PromoDeleteErrorKey = (typeof PROMO_DELETE_ERROR_KEYS)[number];

export type PromoDeleteOutcome =
  /** The window is gone (deleted now, or by somebody else before): back to Settings. */
  | { kind: "deleted" }
  /** It was not deleted, or may not have been: said inside the question, which stays open. */
  | { kind: "refused"; problem: PromoDeleteErrorKey };

/**
 * Deletes window `id` and says what that means for the page. A window that
 * is no longer there is as good as deleted (it is gone either way); a call that
 * got no answer may or may not have deleted it, and the question says so
 * rather than guess (pressing again is safe: a second delete of a window that
 * is gone is `not_found`, which is "deleted").
 */
export async function deletePromo(args: {
  id: string;
  token: string | null;
  remove: PromoDeleteAction;
}): Promise<PromoDeleteOutcome> {
  let reply: PromoWindowDeleteReply;
  try {
    reply = await args.remove(args.token, { id: args.id });
  } catch {
    return { kind: "refused", problem: "maybe" };
  }
  if (reply?.ok === true) return { kind: "deleted" };
  switch (reply?.error) {
    case "not_found":
      return { kind: "deleted" };
    case "timeout":
      return { kind: "refused", problem: "maybe" };
    case "forbidden":
    case "failed":
      return { kind: "refused", problem: reply.error };
    default:
      return { kind: "refused", problem: "generic" };
  }
}
