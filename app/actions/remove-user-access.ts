"use server";

import { getAdminClient } from "@/lib/insforge-admin";
import { revokeAllConnections } from "@/lib/oauth/server";
import { ADMIN_ROLES, AuthError, requireRole } from "@/lib/auth-guard";

/**
 * Demotes a user to `contact`, revoking dashboard access. Admin only.
 *
 * With the role go the doors that do not ask for it: her Google calendar (the
 * bookings copied to it carry clients' details) and the assistants connected to
 * her account. What is already on her calendar stays there; nothing new goes.
 */
export async function removeUserAccess(
  accessToken: string | null,
  userId: string,
): Promise<{ error: string | null }> {
  let caller;
  try {
    caller = await requireRole(accessToken, ADMIN_ROLES);
  } catch (err) {
    if (err instanceof AuthError) return { error: err.message };
    throw err;
  }

  if (!userId) return { error: "Falta el identificador del usuario." };
  if (userId === caller.userId) {
    return { error: "No puedes revocar tu propio acceso." };
  }

  const { error } = await getAdminClient()
    .database.from("profiles")
    .update({
      role: "contact",
      google_access_token: null,
      google_refresh_token: null,
      google_token_expires_at: null,
      google_connected_email: null,
    })
    .eq("id", userId);

  if (error) {
    return {
      error:
        (error as { message?: string }).message ??
        "Error al eliminar el acceso del usuario.",
    };
  }

  const { error: mirrorsError } = await getAdminClient()
    .database.from("booking_calendar_mirrors")
    .delete()
    .eq("owner_id", userId);
  if (mirrorsError) {
    console.error("[remove-user-access] calendar mirrors kept:", mirrorsError);
  }
  await revokeAllConnections(userId);

  return { error: null };
}
