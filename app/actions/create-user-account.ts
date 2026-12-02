"use server";

import { getAdminClient } from "@/lib/insforge-admin";
import { ADMIN_ROLES, AuthError, requireRole } from "@/lib/auth-guard";

/**
 * Creates an auth account on someone else's behalf, from the dashboard.
 *
 * This must never run through the caller's own session: signing the new
 * account in would make an administrator silently become the user she just
 * created. It goes through the Auth server's ADMIN API (`createUser`) with the
 * service key and no cookie store, so the caller's session is untouched, and
 * the account is born confirmed (no email is sent, none is asked for).
 * `requireRole` is what stands between this endpoint and anyone on the
 * internet — Server Actions are public HTTP.
 */
export async function createUserAccount(
  accessToken: string | null,
  email: string,
  password: string,
  name: string,
): Promise<{ userId: string | null; error: string | null }> {
  try {
    await requireRole(accessToken, ADMIN_ROLES);
  } catch (err) {
    if (err instanceof AuthError) return { userId: null, error: err.message };
    throw err;
  }

  const trimmedName = name.trim();
  const { data, error } = await getAdminClient().auth.admin.createUser({
    email: email.trim().toLowerCase(),
    password,
    email_confirm: true,
    user_metadata: { name: trimmedName, full_name: trimmedName },
  });

  const userId = data?.user?.id ?? null;

  return {
    userId,
    error: userId
      ? null
      : ((error as { message?: string } | null)?.message ??
        "Failed to create account."),
  };
}
