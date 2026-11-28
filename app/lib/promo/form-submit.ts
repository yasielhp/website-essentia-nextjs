import type { PromoCouponWarning } from "./coupon-warning";
import {
  inputFromForm,
  type PromoFormErrors,
  type PromoFormState,
  type PromoValidationKey,
} from "./form-state";
import type { PromoField } from "./schema";
import type { PromoSaveReply } from "./save";

/**
 * What the page does with a save, as plain functions over an injected action:
 * the screen presses the button, and everything that DECIDES (what is sent,
 * what each answer means, where each refusal is shown) is here, so a test can
 * run the real decisions with a fake action in the place of the server.
 *
 * `import type` only from `save.ts`: its code is server-only (the admin
 * client), and a type import is erased.
 */

/** The error keys the action answers with, that no field can show. */
type SaveError = Extract<PromoSaveReply, { ok: false }>["error"];

/**
 * The keys of `dashboard.settings.welcomeWindow.errors`: a refusal that has no field to
 * sit under, said as a notice. A tuple so a test can hold each one to a text
 * in both languages.
 */
export const PROMO_ERROR_KEYS = [
  "forbidden",
  "invalid",
  "stale",
  "failed",
  "timeout",
  "generic",
] as const;
export type PromoErrorKey = (typeof PROMO_ERROR_KEYS)[number];

/**
 * What each key the SAVE can answer with becomes. `satisfies Record<…>` makes a
 * new key in `save.ts` a compile error here until it is placed.
 */
export const PROMO_SAVE_ERRORS = {
  forbidden: { notice: "forbidden" },
  invalid: { notice: "invalid" },
  stale: { notice: "stale" },
  failed: { notice: "failed" },
  timeout: { notice: "timeout" },
  unknown_coupon: { field: "couponCode", message: "unknownCoupon" },
} as const satisfies Record<
  SaveError,
  { notice: PromoErrorKey } | { field: PromoField; message: PromoValidationKey }
>;

/**
 * The fields the page draws an error line for. A refusal that names any other
 * (the switch) would sit under nothing, so it is said as a notice instead.
 */
const DRAWN_FIELDS: ReadonlySet<PromoField> = new Set<PromoField>([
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

export type PromoSaveAction = (
  token: string | null,
  input: unknown,
) => Promise<PromoSaveReply>;

export type PromoSubmitOutcome =
  /** Something the form can see is wrong: nothing was sent. */
  | { kind: "blocked"; errors: PromoFormErrors }
  /**
   * `updatedAt` is what the next save of this page must say it was shown;
   * `couponWarning` is what the server found wrong with the coupon at that
   * moment, if anything.
   */
  | {
      kind: "saved";
      updatedAt: string;
      couponWarning: PromoCouponWarning | null;
    }
  /**
   * The server did not answer in time, or the call broke on the way: the
   * window may or may not have been written. The screen says so and offers to
   * reload; saving again is safe (the version it names is refused as stale
   * if the first one landed).
   */
  | { kind: "maybe" }
  /** The window changed since the page opened: nothing was written. The screen offers to reload. */
  | { kind: "stale" }
  /** Refused: `errors` go under their fields, `notice` (when there is one) is said on its own. */
  | { kind: "refused"; errors: PromoFormErrors; notice: PromoErrorKey | null };

export type PromoSubmitArgs = {
  state: PromoFormState;
  token: string | null;
  save: PromoSaveAction;
  /**
   * The `updatedAt` of the window as the page was shown it, or null when it
   * was shown none (a first save). It is ALWAYS sent: the server writes only
   * if the window is still that version.
   */
  expectedUpdatedAt: string | null;
};

/**
 * What the page hands `submitPromo`, assembled in ONE place the page does not
 * decide in: the form as it was when Save was pressed, the version the page
 * holds (`PromoUi.expectedAt`: a string once it has seen or written a row,
 * null while it has seen none), and the session's token, which is always
 * passed (null for an anonymous browser: the server then answers `forbidden`).
 * A page that saw a row sends its `updatedAt`; one that saw none sends `null`,
 * never leaves it out, which the server would read as "no guard".
 */
export function submitRequest(
  submitted: PromoFormState,
  expectedAt: string | null,
  token: string | null,
  save: PromoSaveAction,
): PromoSubmitArgs {
  return {
    state: submitted,
    token,
    save,
    expectedUpdatedAt: expectedAt ?? null,
  };
}

export async function submitPromo(
  args: PromoSubmitArgs,
): Promise<PromoSubmitOutcome> {
  const built = inputFromForm(args.state);
  if (!built.ok) return { kind: "blocked", errors: built.errors };

  let reply: PromoSaveReply;
  try {
    reply = await args.save(args.token, {
      ...built.input,
      expectedUpdatedAt: args.expectedUpdatedAt,
    });
  } catch {
    // A rejected call: the write may have landed before the connection broke.
    return { kind: "maybe" };
  }

  if (reply.ok) {
    return {
      kind: "saved",
      updatedAt: reply.updatedAt,
      couponWarning: reply.couponWarning ?? null,
    };
  }
  if (reply.error === "timeout") return { kind: "maybe" };
  if (reply.error === "stale") return { kind: "stale" };

  const rule = (
    PROMO_SAVE_ERRORS as Record<string, (typeof PROMO_SAVE_ERRORS)[SaveError]>
  )[reply.error];
  // A key this build does not know (a newer server): the generic notice.
  if (!rule) return { kind: "refused", errors: {}, notice: "generic" };
  if ("field" in rule) {
    return {
      kind: "refused",
      errors: { [rule.field]: rule.message },
      notice: null,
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
    };
  }
  return { kind: "refused", errors: {}, notice: rule.notice };
}
