"use server";

import { cookies } from "next/headers";
import { hasLocale } from "next-intl";
import { routing } from "../../i18n/routing";
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE } from "@/constants/i18n";
import { createInsForgeServerClient } from "@/lib/insforge-server";

/**
 * One language per person, wherever they are.
 *
 * The dashboard used to keep its own cookie and the public site another, so a
 * staff member who set the panel to Spanish still met the site in English, and
 * neither choice survived a different browser. The language now lives on the
 * profile, and the cookie is only how a request finds out about it.
 *
 * Writing it in either place writes it in both: whichever selector the person
 * reaches for, the preference follows them.
 */

/** Writes the locale cookie. Safe to call with an unknown or missing value. */
// Writes a cookie, nothing else. A visitor with no account still gets to
// choose a language.
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function applyPreferredLanguage(language?: string | null) {
  if (!hasLocale(routing.locales, language)) return;

  const store = await cookies();
  store.set(LOCALE_COOKIE, language, {
    path: "/",
    maxAge: LOCALE_COOKIE_MAX_AGE,
    sameSite: "lax",
  });
}

/**
 * Records the choice against the signed-in profile and in the cookie.
 *
 * A visitor with no session still gets the cookie — that is how the public
 * site remembers a language for someone who never signs in.
 */
// The row it writes is the caller's own, resolved from their session by
// `getUser(token)` (asked of the Auth server) — not from an id they passed in.
// With no session it returns before touching the database.
// react-doctor-disable-next-line react-doctor/server-auth-actions
export async function setPreferredLanguage(language: string) {
  if (!hasLocale(routing.locales, language)) return;

  await applyPreferredLanguage(language);

  const client = await createInsForgeServerClient();
  if (!client.accessToken) return;
  const { data } = await client.auth.getUser(client.accessToken);
  if (!data?.user) return;

  await client.database
    .from("profiles")
    .update({ preferred_language: language })
    .eq("id", data.user.id);
}
