import type { CouponField } from "./input";
import {
  inputFromForm,
  type CouponFormState,
  type FormErrors,
  type ValidationKey,
} from "./form-state";
import type { CouponActiveReply, CouponSaveReply } from "./save";

/**
 * What the form does with a save, as plain functions over injected actions:
 * the screen presses the button, and everything that DECIDES (what is sent,
 * what each answer means, where each refusal is shown) is here, so a test can
 * run the real decisions with a fake action in the place of the server.
 *
 * `import type` only from `save.ts`: its code is server-only (the admin
 * client), and a type import is erased.
 */

/** The error keys the actions answer with. Types only: `save.ts` stays out of the browser. */
type SaveError = Extract<CouponSaveReply, { ok: false }>["error"];
type SwitchError = Extract<CouponActiveReply, { ok: false }>["error"];

/**
 * The keys of `dashboard.coupons.errors`: a refusal that has no field to sit
 * under, said as a notice. A tuple so a test can hold each one to a text in
 * both languages.
 */
export const ERROR_KEYS = [
  "forbidden",
  "invalid",
  "not_found",
  "stale",
  "failed",
  "timeout",
  "takenAfterTimeout",
  "generic",
] as const;
export type ErrorKey = (typeof ERROR_KEYS)[number];

/**
 * What each key the SAVE can answer with becomes. A refusal about one input
 * sits under it (`field`) and is not repeated as a notice; the rest are
 * notices. `satisfies Record<…>` makes a new key in `save.ts` a compile error
 * here until it is placed.
 */
export const SAVE_ERRORS = {
  forbidden: { notice: "forbidden" },
  invalid: { notice: "invalid" },
  not_found: { notice: "not_found" },
  stale: { notice: "stale" },
  failed: { notice: "failed" },
  timeout: { notice: "timeout" },
  code_taken: { field: "code", message: "codeTaken" },
  code_locked: { field: "code", message: "codeLocked" },
  // A service the CONDITIONS name (the server then says `field: "eligibility"`)
  // is a different message from one of the coupon's own services: see below.
  unknown_service: { field: "serviceIds", message: "unknownService" },
  unknown_tier: { field: "tierIds", message: "unknownTier" },
  unknown_segment: { field: "eligibility", message: "unknownSegment" },
  discount_never_applies: { field: "discountValue", message: "neverApplies" },
} as const satisfies Record<
  SaveError,
  { notice: ErrorKey } | { field: CouponField; message: ValidationKey }
>;

/** The keys of the SWITCH's answers: all notices. */
export const SWITCH_ERRORS = {
  forbidden: "forbidden",
  invalid: "invalid",
  not_found: "not_found",
  failed: "failed",
  timeout: "timeout",
} as const satisfies Record<SwitchError, ErrorKey>;

export type SaveTarget = { kind: "create" } | { kind: "update"; id: string };

export type SaveActions = {
  create: (token: string | null, input: unknown) => Promise<CouponSaveReply>;
  update: (
    token: string | null,
    id: string,
    input: unknown,
  ) => Promise<CouponSaveReply>;
};

export type SubmitOutcome =
  /** Something the form can see is wrong: nothing was sent. */
  | { kind: "blocked"; errors: FormErrors }
  /**
   * `updatedAt` is what the next edit of this form must say it was shown; null
   * when the answer did not carry it, which turns the guard off for that edit
   * (sending the old one would be refused as stale by the very save that
   * moved it on).
   */
  | { kind: "saved"; id: string; code: string; updatedAt: string | null }
  /**
   * The server did not answer in time, or the call broke on the way: the coupon
   * may or may not have been written. The screen says so and offers to reload.
   */
  | { kind: "maybe" }
  /**
   * The coupon changed since the form opened (somebody edited it, or switched
   * it): nothing was written. The screen says so and offers to reload it.
   */
  | { kind: "stale" }
  /**
   * A creation that was tried before and got no answer now finds its code
   * taken: almost certainly by the coupon the first try wrote. The screen
   * says so and sends her to the list instead of showing a plain "code taken".
   */
  | { kind: "takenAfterTimeout" }
  /** Refused: `errors` go under their fields, `notice` (when there is one) is said on its own. */
  | { kind: "refused"; errors: FormErrors; notice: ErrorKey | null };

export async function submitCoupon(args: {
  state: CouponFormState;
  target: SaveTarget;
  token: string | null;
  actions: SaveActions;
  /**
   * The ids of the saved segments, when the screen has read them: a segment
   * picked that is not among them (deleted since) is refused here, on its
   * field, instead of costing a round trip. Null or absent: the server's own
   * check (`unknown_segment`) decides.
   */
  knownSegmentIds?: string[] | null;
  /**
   * An edit: the `updatedAt` of the coupon as the screen was shown it. The
   * server then writes only if the coupon still has it, so two administrators
   * editing one coupon do not overwrite each other in silence. A creation
   * sends none (the server refuses the key there).
   */
  expectedUpdatedAt?: string | null;
  /**
   * A creation: an earlier try of this same form got no answer (`maybe`). Its
   * write may have landed, and a retry then answers `code_taken` for the
   * administrator's own coupon.
   */
  afterTimeout?: boolean;
}): Promise<SubmitOutcome> {
  const built = inputFromForm(args.state);
  if (!built.ok) return { kind: "blocked", errors: built.errors };
  if (
    args.state.who === "segment" &&
    args.knownSegmentIds &&
    !args.knownSegmentIds.includes(args.state.segmentId.trim().toLowerCase())
  ) {
    return { kind: "blocked", errors: { eligibility: "unknownSegment" } };
  }

  let reply: CouponSaveReply;
  try {
    reply =
      args.target.kind === "create"
        ? await args.actions.create(args.token, built.input)
        : await args.actions.update(
            args.token,
            args.target.id,
            args.expectedUpdatedAt
              ? { ...built.input, expectedUpdatedAt: args.expectedUpdatedAt }
              : built.input,
          );
  } catch {
    // A rejected call: the write may have landed before the connection broke.
    return { kind: "maybe" };
  }

  if (reply.ok) {
    return {
      kind: "saved",
      id: reply.id,
      code: reply.code,
      updatedAt: reply.updatedAt ?? null,
    };
  }
  if (reply.error === "timeout") return { kind: "maybe" };
  if (reply.error === "stale") return { kind: "stale" };
  if (
    reply.error === "code_taken" &&
    args.target.kind === "create" &&
    args.afterTimeout
  ) {
    return { kind: "takenAfterTimeout" };
  }
  // A service named by the conditions, not by the scope, is under "Who".
  if (reply.error === "unknown_service" && reply.field === "eligibility") {
    return {
      kind: "refused",
      errors: { eligibility: "unknownConditionService" },
      notice: null,
    };
  }

  const rule = (SAVE_ERRORS as Record<string, (typeof SAVE_ERRORS)[SaveError]>)[
    reply.error
  ];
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
  if (reply.error === "invalid" && reply.field) {
    return {
      kind: "refused",
      errors: { [reply.field]: "invalidField" },
      notice: null,
    };
  }
  return { kind: "refused", errors: {}, notice: rule.notice };
}

/**
 * What pressing a coupon's switch does, given whether it is on NOW. Turning ON
 * writes at once; turning OFF asks first, because it stops the coupon for new
 * bookings and the screen says what it will stop.
 */
export function switchPress(isOn: boolean): "write" | "ask" {
  return isOn ? "ask" : "write";
}

/** The notice for a failed switch; an answer this build does not know is the generic one. */
export function switchNotice(reply: CouponActiveReply): ErrorKey | null {
  if (reply.ok) return null;
  return (SWITCH_ERRORS as Record<string, ErrorKey>)[reply.error] ?? "generic";
}
