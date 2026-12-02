import { cookies } from "next/headers";
import { clientIp } from "@/lib/auth-security";
import {
  CLAIM_COOKIE,
  CLAIM_COOKIE_OPTIONS,
  withClaim,
} from "@/lib/bookings/draft-claim";
import { SIGNING_SECRET_VARIABLES } from "@/lib/env";

/**
 * Who is on the other side of a public booking action: her claims on the
 * bookings this browser started (`draft-claim.ts`) and her address, for the
 * rate limits. Read from the request; outside one (a test, a script) it is
 * nobody's: no claims, no address.
 */
export type Visitor = { claims: string | null; ip: string | null };

export async function readVisitor(): Promise<Visitor> {
  let claims: string | null = null;
  let ip: string | null = null;
  try {
    claims = (await cookies()).get(CLAIM_COOKIE)?.value ?? null;
  } catch {
    // Not in a request.
  }
  try {
    ip = await clientIp();
  } catch {
    // Not in a request.
  }
  return { claims, ip };
}

/**
 * Gives this browser the claim on a booking the server just wrote for it.
 *
 * Two things can go wrong and they are not alike. Outside a request (a test, a
 * script) there is no cookie to set and that is fine, silently. Failing to SIGN
 * the claim (no `BOOKING_CLAIM_SECRET`, `OAUTH_STATE_SECRET` or
 * `SUPABASE_SERVICE_ROLE_KEY` set) is a deployment fault: the draft is already
 * written, the visitor gets no claim and every later step refuses her, so it is
 * reported with the variables' names (never a value) and not swallowed.
 */
export async function rememberClaim(
  visitor: Visitor,
  bookingId: string,
): Promise<void> {
  let claims: string;
  try {
    claims = withClaim(visitor.claims, bookingId);
  } catch (error) {
    console.error(
      `[booking-claim] could not sign the claim on booking ${bookingId}; the visitor will not be able to continue it. Set ${SIGNING_SECRET_VARIABLES["booking-claim"].join(", ")} (see env.example).`,
      error instanceof Error ? error.message : error,
    );
    return;
  }
  try {
    (await cookies()).set(CLAIM_COOKIE, claims, CLAIM_COOKIE_OPTIONS);
  } catch {
    // Not in a request: nothing to remember it in.
  }
}
