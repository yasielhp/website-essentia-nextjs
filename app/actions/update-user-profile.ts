"use server";

import { getAdminClient } from "@/lib/insforge-admin";
import { ADMIN_ROLES, AuthError, requireRole } from "@/lib/auth-guard";
import type { UpdateUserProfileInput } from "@/types/user";

/**
 * Updates a staff profile, optionally changing the auth email. Admin only.
 *
 * This action can grant the `admin` role, so an unauthenticated caller could
 * previously promote themselves. The role check is the whole point.
 */
export async function updateUserProfile(
  accessToken: string | null,
  input: UpdateUserProfileInput,
): Promise<{ error: string | null }> {
  try {
    await requireRole(accessToken, ADMIN_ROLES);
  } catch (err) {
    if (err instanceof AuthError) return { error: err.message };
    throw err;
  }

  const {
    userId,
    email,
    firstName,
    lastName,
    phone,
    gender,
    preferredLanguage,
    role,
    currentEmail,
    avatarUrl,
    jobTitle,
    schedule,
    slotIntervalMinutes,
  } = input;

  if (!userId) return { error: "Falta el identificador del usuario." };

  const trimEmail = email.trim().toLowerCase();
  const fullName = [firstName.trim(), lastName.trim()]
    .filter(Boolean)
    .join(" ");

  // Sync the auth user's email through the Auth server's admin API, confirmed
  // (an administrator vouches for the address: no email is sent to it).
  const emailChanged =
    trimEmail && trimEmail !== currentEmail.trim().toLowerCase();
  if (emailChanged) {
    const { error: authError } =
      await getAdminClient().auth.admin.updateUserById(userId, {
        email: trimEmail,
        email_confirm: true,
      });
    if (authError) {
      return {
        error: `Error al actualizar el email de autenticación: ${
          (authError as { message?: string }).message ?? "error desconocido"
        }`,
      };
    }
  }

  const { error: profileError } = await getAdminClient()
    .database.from("profiles")
    .update({
      role,
      first_name: firstName.trim(),
      last_name: lastName.trim() || null,
      full_name: fullName,
      email: trimEmail || null,
      phone: phone.trim() || null,
      gender,
      preferred_language: preferredLanguage,
      avatar_url: avatarUrl || null,
      ...(jobTitle !== undefined ? { job_title: jobTitle || null } : {}),
      // Only staff hold a schedule; leaving it out keeps the stored value
      // rather than writing a default over it.
      ...(schedule ? { schedule } : {}),
      ...(slotIntervalMinutes != null
        ? { slot_interval_minutes: slotIntervalMinutes }
        : {}),
    })
    .eq("id", userId);

  if (profileError) {
    return {
      error:
        (profileError as { message?: string }).message ??
        "Error al actualizar el perfil.",
    };
  }

  return { error: null };
}
