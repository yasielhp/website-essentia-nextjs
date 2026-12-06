"use server";

import { resumeBookingCore } from "@/lib/bookings/resume-booking";
import type { ResumeResult } from "@/lib/bookings/resume-link";
import { readVisitor } from "@/lib/bookings/visitor";

/**
 * The link of the «payment not completed» email: what the booking it names
 * looked like, so the form can rebuild it and pay it as a NEW booking.
 *
 * Public on purpose, like the booking form: a guest has no session. It takes
 * the input as `unknown` and hands it to `resumeBookingCore`
 * (`app/lib/bookings/resume-booking.ts`), which checks it against a strict
 * schema, keeps a brake per caller, verifies the signed token, answers only
 * for a web booking released because its payment never arrived, writes
 * nothing, answers within a deadline of its own and always in one of two
 * shapes. The door passes the visitor (her address, for the brake) and
 * NOTHING else: the deadline, the clock and the stand-ins of the core are not
 * arguments of an action, because every argument of an action comes from the
 * browser.
 *
 * No `try` here: the core never throws, and `readVisitor` catches its own
 * failures. A rejected call can then only be a transport failure, which the
 * form treats as a link that does not work.
 */

// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function resumeBooking(input: unknown): Promise<ResumeResult> {
  return resumeBookingCore(input, { visitor: await readVisitor() });
}
