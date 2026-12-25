/**
 * The booking page opened from the «payment not completed» email:
 * `/booking?resume=<token>` (`/es/reserva?resume=…` in Spanish). Pure and
 * client-safe: the form reads the token once, takes it off the address, and
 * asks the server what it names (`resumeBooking`). The token is only a name for
 * the server to check (`resume-token.ts`); nothing is decided here.
 */

/** The query parameter of the link. */
export const RESUME_PARAM = "resume";

/** Longer than any token the server makes (`RESUME_TOKEN_MAX_LENGTH`). */
const MAX_TOKEN_LENGTH = 200;
/** base64url and the one dot between the two halves. */
const TOKEN_CHARS = /^[A-Za-z0-9_.-]+$/;

/** Anything with `get`, as `useSearchParams()` and `URLSearchParams` have. */
type Params = { get(name: string): string | null };

/**
 * The token of the link, or null: none, empty, too long, or with a character
 * no token has. Shape only; the server decides whether it is good.
 */
export function resumeTokenFromSearch(
  search: string | Params | null | undefined,
): string | null {
  if (search === null || search === undefined) return null;
  try {
    const params =
      typeof search === "string" ? new URLSearchParams(search) : search;
    const token = params.get(RESUME_PARAM)?.trim() ?? "";
    if (token === "" || token.length > MAX_TOKEN_LENGTH) return null;
    return TOKEN_CHARS.test(token) ? token : null;
  } catch {
    return null;
  }
}

/**
 * The same address without the token, every other parameter kept in its order,
 * the path and the fragment as they were: a reload, or the address shared,
 * does not ask about the link again.
 */
export function withoutResumeParam(
  pathname: string,
  search: string,
  hash = "",
): string {
  let rest = "";
  try {
    const params = new URLSearchParams(search);
    params.delete(RESUME_PARAM);
    rest = params.toString();
  } catch {
    rest = "";
  }
  return `${pathname}${rest ? `?${rest}` : ""}${hash}`;
}

/**
 * What the form needs to rebuild a booking whose payment never arrived, and
 * nothing more. The prices are the session type's as the form holds them (the
 * centre's, and the online one); the server decides the real price again when
 * the new booking is written.
 */
export type ResumedBooking = {
  serviceId: string;
  tierId: string;
  tierLabel: string | null;
  /** `"60 min"`, the RESERVED length: the free hours are asked with it. */
  duration: string | null;
  /** What the form shows instead, when the session type advertises another. */
  shownDuration?: string;
  price: number | null;
  priceOnline: number | null;
  staffId: string | null;
  staffName: string | null;
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:MM`. */
  time: string;
  /** The session's hour is already past (Canary time): she picks another. */
  hourPassed: boolean;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  /** What she wrote, without the line the server adds. */
  notes: string;
  /** The coupon the booking carried, as a code; the payment step judges it again. */
  couponCode: string | null;
};

/** The one answer: the booking, or nothing, never why. */
export type ResumeResult =
  { ok: true; booking: ResumedBooking } | { ok: false };
