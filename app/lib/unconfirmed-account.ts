import { getAdminClient } from "@/lib/insforge-admin";
import { findAccount, type Account } from "@/lib/auth-security";

/**
 * Whether an address belongs to an account whose address was never confirmed.
 *
 * The verification code is the only thing that asks, and it asks on BOTH sides
 * (issuing a code, `sendAccountCode("verify")`, and accepting one,
 * `verifyEmail`), because the code signs the person in and the Auth server's
 * `type: "email"` check accepts a code from either of the user's token columns:
 * a RESET code would verify too. Without this gate on the accepting side, a
 * reset code would be a passwordless login that skips the password's lock
 * counters. SERVER ONLY, not a `"use server"` module.
 *
 * `unavailable` is an infrastructure failure (the lookup could not be made),
 * which is not an answer about the address: callers must not treat it as one.
 */
export type UnconfirmedLookup =
  | { status: "unconfirmed"; account: Account }
  | { status: "not_eligible" }
  | { status: "unavailable" };

export async function findUnconfirmedAccount(
  address: string,
): Promise<UnconfirmedLookup> {
  try {
    const account = await findAccount(address);
    if (!account) return { status: "not_eligible" };

    const { data, error } = await getAdminClient().auth.admin.getUserById(
      account.id,
    );
    if (error) {
      // A user the Auth server does not know is an answer; anything else is
      // not.
      const status = (error as { status?: number }).status;
      return status === 404
        ? { status: "not_eligible" }
        : { status: "unavailable" };
    }
    const user = data?.user as {
      email_confirmed_at?: string | null;
      confirmed_at?: string | null;
    } | null;
    if (!user) return { status: "not_eligible" };
    if (user.email_confirmed_at || user.confirmed_at) {
      return { status: "not_eligible" };
    }
    return { status: "unconfirmed", account };
  } catch (error) {
    console.error(
      "[unconfirmed-account] lookup failed:",
      error instanceof Error ? error.message : "unknown",
    );
    return { status: "unavailable" };
  }
}
