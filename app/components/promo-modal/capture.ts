import { isValidEmail } from "@/utils/email";

/**
 * What the form of a `capture` window decides before and after it talks to the
 * server, as pure functions. The form is the visitor's own box and the server
 * judges everything again (`app/lib/promo/subscribe.ts`): this is only so she
 * is told what is wrong before a round trip, and in words.
 */

/** What the door answers (`WindowSubscribeReply`), or `ok`. */
export type CaptureOutcome =
  "ok" | "invalid" | "rate_limited" | "unavailable" | "failed";

/** The keys of `common.promoModal.capture.errors`. */
export type CaptureProblem =
  | "emailRequired"
  | "emailInvalid"
  | "consentRequired"
  | "rateLimited"
  | "unavailable"
  | "failed";

export type CaptureFormErrors = {
  email?: CaptureProblem;
  consent?: CaptureProblem;
};

/** What is wrong with the form as typed; empty when it can be sent. */
export function captureFormErrors(
  email: string,
  consent: boolean,
): CaptureFormErrors {
  const errors: CaptureFormErrors = {};
  const typed = email.trim();
  if (typed === "") errors.email = "emailRequired";
  else if (!isValidEmail(typed)) errors.email = "emailInvalid";
  if (!consent) errors.consent = "consentRequired";
  return errors;
}

/**
 * What the visitor is told when the door did not take the address. `ok` is
 * nothing (the form gives way to the same thanks for everybody); `invalid` is
 * the generic sentence, since the form already judged what it could.
 */
export function problemOfOutcome(
  outcome: CaptureOutcome,
): CaptureProblem | null {
  switch (outcome) {
    case "ok":
      return null;
    case "rate_limited":
      return "rateLimited";
    case "unavailable":
      return "unavailable";
    default:
      return "failed";
  }
}
