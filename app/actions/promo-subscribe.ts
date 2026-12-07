"use server";

import { readVisitor } from "@/lib/bookings/visitor";
import {
  subscribeFromWindowCore,
  type WindowSubscribeReply,
} from "@/lib/promo/subscribe";

/**
 * The welcome window asks for an address (a `capture` window): it goes on the
 * newsletter and the coupon's code is e-mailed to it.
 *
 * Public on purpose, like the footer's form: a visitor has no session. The
 * input is `unknown` (every argument of an action is whatever the caller
 * posted) and goes to `subscribeFromWindowCore`, which checks a strict schema,
 * chooses the window and its code ITSELF from what the route answers from, keeps
 * two brakes and answers the same to every good address. The door passes the
 * visitor (her address, for the brake) and nothing else: the stand-ins of the
 * core are not arguments of an action.
 */

// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function subscribeFromWelcomeWindow(
  input: unknown,
): Promise<WindowSubscribeReply> {
  return subscribeFromWindowCore(input, { visitor: await readVisitor() });
}
