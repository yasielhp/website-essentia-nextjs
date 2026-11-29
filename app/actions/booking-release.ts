"use server";

import {
  releaseAbandonedCore,
  type ReleaseResult,
} from "@/lib/bookings/release-abandoned";
import { readVisitor } from "@/lib/bookings/visitor";

/**
 * A client who came back from the bank without paying lets go of her booking,
 * so she can start a new one with its hour and its coupon's use free.
 *
 * Public on purpose, like the booking form: a guest has no session. It takes
 * the input as `unknown` and hands it to `releaseAbandonedCore`
 * (`app/lib/bookings/release-abandoned.ts`), which checks it against a strict
 * schema, keeps a brake per caller, acts ONLY on a booking this browser holds
 * the claim of, that is waiting for its payment and holds no money, answers
 * within a deadline of its own and always in one shape. The door passes the
 * visitor (her claims and her address) and NOTHING else: the deadline and the
 * stand-ins of the core are not arguments of an action, because every
 * argument of an action comes from the browser.
 *
 * No `try` here: the core never throws, and `readVisitor` catches its own
 * failures. A rejected call can then only be a transport failure, which the
 * form treats as "nothing was released".
 */

// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function releaseAbandonedBooking(
  input: unknown,
): Promise<ReleaseResult> {
  return releaseAbandonedCore(input, { visitor: await readVisitor() });
}
