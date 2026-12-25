"use server";

import { cookies } from "next/headers";
import { getAdminClient } from "@/lib/insforge-admin";
import { createAuthClient } from "@/lib/auth-client";
import { AuthError, authenticate } from "@/lib/auth-guard";
import { writeSessionCookies } from "@/lib/auth-session";
import { revokeAllConnections } from "@/lib/oauth/server";

/**
 * Sets a user's password.
 *
 * Allowed for administrators (resetting any account) and for any signed-in user
 * changing their own password. `accessToken` is the caller's access token:
 * Server Actions are public HTTP endpoints, so without this check anyone could
 * reset an administrator's password. See `app/lib/auth-guard.ts`.
 *
 * The change goes through the Auth server's admin API (`updateUserById`, the
 * service key): there is no database function that writes the auth tables
 * any more.
 *
 * GoTrue ends EVERY session of an account whose password is changed that way
 * (seen against a real 2.186: `auth.sessions` is emptied and the refresh token
 * is "not found"), the caller's own included, so somebody changing HER OWN
 * password would find her next request signed out with no word of why. She is
 * signed in again with the new password and her cookies are rewritten; every
 * other device stays out, which is what a password change is for. An
 * administrator changing somebody else's password does not touch her own
 * session.
 *
 * The assistants connected to that account (OAuth) are cut off with it.
 */
export async function setUserPassword(
  accessToken: string | null,
  userId: string,
  newPassword: string,
): Promise<{ error: string | null }> {
  let caller;
  try {
    caller = await authenticate(accessToken);
  } catch (err) {
    if (err instanceof AuthError) return { error: err.message };
    throw err;
  }

  if (!userId) return { error: "Falta el identificador del usuario." };

  const isSelf = caller.userId === userId;
  if (!isSelf && caller.role !== "admin") {
    return { error: "No tienes permisos para cambiar esta contraseña." };
  }
  if (!newPassword || newPassword.length < 8) {
    return { error: "La contraseña debe tener al menos 8 caracteres." };
  }

  const { error } = await getAdminClient().auth.admin.updateUserById(userId, {
    password: newPassword,
  });

  if (error) {
    return {
      error:
        (error as { message?: string }).message ??
        "Error al actualizar la contraseña.",
    };
  }

  await revokeAllConnections(userId);

  if (isSelf) await keepHerSignedIn(caller.verifiedEmail, newPassword);

  return { error: null };
}

/**
 * Starts a new session for the person who just changed her own password, on
 * the cookies of this request. Never throws and never fails the change: if it
 * cannot, she meets the sign-in page on her next request, which is what the
 * Auth server's revocation alone would have done.
 */
async function keepHerSignedIn(
  email: string | null,
  password: string,
): Promise<void> {
  if (!email) return;
  try {
    const { data, error } = await createAuthClient().signInWithPassword({
      email,
      password,
    });
    if (error || !data?.session) {
      console.error("[set-user-password] could not start the new session:", {
        status: (error as { status?: number } | null)?.status,
        code: (error as { code?: string } | null)?.code,
      });
      return;
    }
    const store = await cookies();
    writeSessionCookies(
      store,
      {
        accessToken: data.session.access_token,
        refreshToken: data.session.refresh_token,
      },
      (name) => store.has(name),
    );
  } catch (thrown) {
    console.error(
      "[set-user-password] could not start the new session:",
      thrown instanceof Error ? thrown.message : "unknown",
    );
  }
}
