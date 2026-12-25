"use server";

import { applyPreferredLanguage } from "./preferred-language";

import { cookies } from "next/headers";
import { createInsForgeServerClient } from "@/lib/insforge-server";
import { createAuthClient } from "@/lib/auth-client";
import {
  classifyAuthError,
  clearSessionCookies,
  isSessionGone,
  refreshSessionOnce,
  writeSessionCookies,
} from "@/lib/auth-session";
import { deliverAfterResponse, sendAccountCode } from "@/lib/auth-mail";
import {
  ACCESS_TOKEN_COOKIE,
  REFRESH_TOKEN_COOKIE,
} from "@/lib/session-cookies";
import { findUnconfirmedAccount } from "@/lib/unconfirmed-account";
import {
  signInSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  signUpSchema,
  verifyEmailSchema,
  parseErrors,
} from "@/lib/schemas";
import { revokeAllConnections } from "@/lib/oauth/server";
import { getAdminClient } from "@/lib/insforge-admin";
import { writeContact } from "@/lib/contacts/write-contact";
import {
  LOCK_THRESHOLD,
  accountFailures,
  activeLock,
  backoffMs,
  clearLock,
  clientIp,
  createLock,
  findAccount,
  ipOverCeiling,
  openAttempt,
  recordAuthEvent,
  codeFailures,
  codeRequests,
  codeRequestsFromIp,
  userAgent,
  wait,
  signupsFromIp,
  CODE_ATTEMPTS,
  CODE_REQUEST_IP_LIMIT,
  CODE_REQUEST_LIMIT,
  SIGNUP_IP_LIMIT,
} from "@/lib/auth-security";
import { notifyAccountLocked } from "@/lib/auth-security-notify";

/**
 * The auth mutations, run where the cookies can be written.
 *
 * The refresh token is httpOnly and belongs to this domain, so anything that
 * establishes or clears a session has to happen on the server. Supabase Auth
 * is asked through a NEW stateless client for every call (`createAuthClient`),
 * which keeps no session of its own: the actions below write the cookies
 * (`app/lib/auth-session.ts`) and hand the browser only `{ id, email }` — never
 * a token, and never the Auth server's user object.
 *
 * Accounts are created already confirmed (admin API, `email_confirm: true`),
 * so there is no confirmation step. Password-reset and verification codes come
 * from the admin API's `generateLink` (it sends nothing) and go out through
 * Resend (`app/lib/auth-mail.ts`).
 *
 * Only async functions are exported from this file: a `"use server"` module
 * that exports a type or a constant compiles fine and then crashes at runtime.
 */

/** What the browser gets of a user: enough to route and greet, no more. */
function publicUser(user: {
  id: string;
  email?: string | null;
  user_metadata?: { name?: unknown } | null;
}) {
  const name = user.user_metadata?.name;
  return {
    id: user.id,
    email: user.email ?? "",
    ...(typeof name === "string" && name ? { name } : {}),
  };
}

/** Writes the session of a sign-in to the cookies of the current request. */
async function startSession(session: {
  access_token: string;
  refresh_token: string;
}): Promise<void> {
  const store = await cookies();
  writeSessionCookies(
    store,
    { accessToken: session.access_token, refreshToken: session.refresh_token },
    (name) => store.has(name),
  );
}

export async function signInWithPassword(email: string, password: string) {
  /**
   * The same schema the form runs, run again where it counts.
   *
   * A Server Action is an HTTP endpoint: the browser check is a courtesy to
   * the person typing, not a control. Zod also trims and lowercases the
   * address here, which is what makes the counters below agree with each other
   * — "Ana@x.com" and "ana@x.com " are one account, and were two counters.
   */
  const parsed = signInSchema.safeParse({ email, password });
  if (!parsed.success) {
    return {
      user: null,
      role: null,
      error: {
        code: "invalid" as const,
        fields: parseErrors(signInSchema, { email, password }),
      },
    };
  }

  const address = parsed.data.email;
  const ip = await clientIp();
  const agent = await userAgent();

  // On the trail before anything is counted: see `openAttempt`.
  const attempt = await openAttempt({
    email: address,
    outcome: "bad_password",
    ip,
    userAgent: agent,
  });

  /**
   * The connection's allowance, spent before the account's.
   *
   * Without this, five guesses per account is no limit at all: a script walks
   * a list of ten thousand addresses and never touches a ceiling. It is also
   * checked before the lock, so a barrage costs one read rather than two.
   */
  if (await ipOverCeiling(ip, attempt.own)) {
    await attempt.settle("rate_limited");
    return {
      user: null,
      role: null,
      error: { code: "ip_rate_limited" as const },
    };
  }

  const failures = (await accountFailures(address)) - attempt.own;

  // Past the threshold with no lock standing yet: the others were sent at the
  // same time, and one of them is writing it.
  if (failures >= LOCK_THRESHOLD || (await activeLock(address))) {
    await attempt.settle("locked");
    return { user: null, role: null, error: { code: "locked" as const } };
  }

  /**
   * The wait comes before the password is checked, not after it fails.
   *
   * Put it after, and a script learns the answer at full speed and only pays
   * for being wrong. Here the fourth guess costs five seconds whether or not
   * it was right.
   */
  await wait(backoffMs(failures));

  const { data, error } = await createAuthClient().signInWithPassword({
    email: address,
    password: parsed.data.password,
  });

  if (error || !data?.user || !data.session) {
    const failure = error ? classifyAuthError(error) : "other";

    // The account exists but its address was never confirmed. That is not a
    // wrong password, so it must not spend an attempt: somebody who never
    // confirmed would otherwise lock themselves out by trying five times.
    if (failure === "unconfirmed") {
      await attempt.release();
      return { user: null, role: null, error: { code: "unverified" as const } };
    }

    // Only a wrong password counts. The Auth server being down, slow or
    // rate-limiting THIS server (every request of the site comes from the same
    // few addresses) says nothing about the caller, and counting it would lock
    // real accounts during an outage.
    if (failure !== "invalid_credentials") {
      console.error("[auth] sign-in could not be checked:", {
        failure,
        status: (error as { status?: number } | null)?.status,
        code: (error as { code?: string } | null)?.code,
      });
      await attempt.release();
      return { user: null, role: null, error: { code: "generic" as const } };
    }

    /**
     * The account behind the address, if there is one. Only ever used to tell
     * the two failures apart in the trail and to know where to send the
     * notice — the caller is told the same thing either way.
     */
    const account = await findAccount(address);

    await attempt.settle(
      account ? "bad_password" : "unknown_email",
      account?.id ?? null,
    );

    const total = failures + 1;

    if (total >= LOCK_THRESHOLD) {
      const lock = await createLock(address, total);
      // The notice can only go to an address somebody owns. A lock on an
      // address nobody owns still stands — it is what stops the guessing —
      // it just has no inbox to announce itself to.
      if (lock && account) {
        await notifyAccountLocked(account, total, lock.unlock_token);
      }
      return { user: null, role: null, error: { code: "locked" as const } };
    }

    return {
      user: null,
      role: null,
      error: {
        code: "bad_credentials" as const,
        remaining: LOCK_THRESHOLD - total,
      },
    };
  }

  await attempt.settle("success", data.user.id);

  // A correct password ends any lock still standing. The trail keeps the
  // failures that led to it; only the door reopens.
  await clearLock(address);

  await startSession(data.session);

  /**
   * The role comes back with the sign-in, because the caller needs it
   * immediately to decide where to land — staff and partners go to the
   * dashboard, everyone else to their account.
   *
   * It has to be read here rather than in the browser: the cookies were only
   * just written, and the browser has no session of its own until the next
   * page load. Asking it sent every partner to `/account`. It is read with the
   * service key and the id of the user who just proved who she is, instead of
   * through a client that would have to pick the new cookie up again.
   */
  const { data: profile } = await getAdminClient()
    .database.from("profiles")
    .select("role, preferred_language")
    .eq("id", data.user.id)
    .maybeSingle();

  await applyPreferredLanguage(
    (profile as { preferred_language?: string } | null)?.preferred_language,
  );

  return {
    user: publicUser(data.user),
    role: (profile as { role?: string } | null)?.role ?? null,
    error: null,
  };
}

export async function signUp(
  email: string,
  password: string,
  name: string,
  newsletter = false,
) {
  const parsed = signUpSchema.safeParse({ email, password, name });
  if (!parsed.success) {
    return {
      user: null,
      requireEmailVerification: false,
      error: {
        code: "invalid" as const,
        fields: parseErrors(signUpSchema, { email, password, name }),
      },
    };
  }

  const address = parsed.data.email;
  const ip = await clientIp();
  const agent = await userAgent();

  /**
   * Capping the resend button alone would close nothing: this form sends the
   * very same verification email, so an attacker would simply register the
   * victim's address over and over instead of pressing resend. Counted per
   * address for that, and per connection for the account farm.
   */
  const [byAddress, byConnection] = await Promise.all([
    codeRequests("verify", address),
    signupsFromIp(ip),
  ]);

  if (byAddress >= CODE_REQUEST_LIMIT || byConnection >= SIGNUP_IP_LIMIT) {
    await recordAuthEvent({
      email: address,
      outcome: "signup_throttled",
      ip,
      userAgent: agent,
    });
    return {
      user: null,
      requireEmailVerification: false,
      error: { code: "throttled" as const },
    };
  }

  const admin = getAdminClient();
  const fullName = parsed.data.name?.trim() ?? "";

  // The account is created already confirmed: there is no confirmation step.
  // Through the admin API and not `auth.signUp`, which would send the Auth
  // server's own email (no SMTP is configured on it) and would not sign the
  // new user in.
  const { data, error } = await admin.auth.admin.createUser({
    email: address,
    password: parsed.data.password,
    email_confirm: true,
    user_metadata: { name: fullName, full_name: fullName },
  });

  if (error || !data?.user) {
    return {
      user: null,
      requireEmailVerification: false,
      // The one thing worth telling apart: an address already registered is a
      // person who should be signing in, not an error to shrug at. (The Auth
      // server answers 422 `email_exists`; Insforge answered 409.)
      error: {
        code: (error && classifyAuthError(error) === "exists"
          ? "email_taken"
          : "generic") as "email_taken" | "generic",
      },
    };
  }

  // The profile is written here, with the service key, and not by the browser
  // after the sign-up: `profiles` allows no insert to its own user, so the
  // browser's attempt was refused in silence and left an account with no role,
  // no name and no address for the dashboard to read (six of them by
  // 2026-09-04). The role is a constant, never something the caller sent, and
  // it is the one the browser used to send: `contact`, the least privileged
  // value every version of `profiles_role_check` allows (the trigger
  // `profiles_guard_role` would have forced `client` on a browser insert, a
  // value the constraint in the repo's migrations does not list; the service
  // key passes the trigger untouched). A profile that already exists (23505,
  // the unique id) is left as it is.
  const writeProfile = async (): Promise<{ code?: string } | null> => {
    try {
      const { error: failure } = await admin.database.from("profiles").insert([
        {
          id: data.user.id,
          role: "contact",
          full_name: fullName || null,
          email: address,
          // Only ever a yes: a blank box is not a no.
          ...(newsletter ? { newsletter_subscribed: true } : {}),
        },
      ]);
      return failure ? { code: (failure as { code?: string }).code } : null;
    } catch (thrown) {
      return {
        code: `thrown:${thrown instanceof Error ? thrown.name : "unknown"}`,
      };
    }
  };

  // Once more when it fails: a blip of the database should not cost the
  // person her sign-up. A duplicate (23505) is the profile already being
  // there, which is what was wanted.
  let profileFailure = await writeProfile();
  if (profileFailure && profileFailure.code !== "23505") {
    profileFailure = await writeProfile();
  }

  if (profileFailure && profileFailure.code !== "23505") {
    // An account with no profile is the orphan this action exists to avoid:
    // every guarded action answers 403 for it and signing up again says the
    // address is taken. Take the account back and say it failed, so the
    // person can simply try again.
    console.error("[signUp] could not create the profile:", {
      code: profileFailure.code,
    });
    try {
      const { error: removeError } = await admin.auth.admin.deleteUser(
        data.user.id,
      );
      if (removeError) {
        console.error(
          "[signUp] could not remove the account left without a profile:",
          {
            status: (removeError as { status?: number }).status,
          },
        );
      }
    } catch (thrown) {
      console.error(
        "[signUp] could not remove the account left without a profile:",
        thrown instanceof Error ? thrown.message : "unknown",
      );
    }
    return {
      user: null,
      requireEmailVerification: false,
      error: { code: "generic" as const },
    };
  }

  // Signed in straight away, as the old sign-up did when nothing had to be
  // confirmed. If that fails the account still exists: the person is sent on
  // and meets the sign-in page.
  const signedIn = await createAuthClient().signInWithPassword({
    email: address,
    password: parsed.data.password,
  });
  if (signedIn.data?.session) {
    await startSession(signedIn.data.session);
  } else {
    console.error("[signUp] the new account could not be signed in:", {
      code: (signedIn.error as { code?: string } | null)?.code,
    });
  }

  // Two rows, because the sign-up spends both budgets: one account from this
  // connection, and one verification email to this address.
  await recordAuthEvent({
    email: address,
    outcome: "signup_attempt",
    userId: data.user.id,
    ip,
    userAgent: agent,
  });
  await recordAuthEvent({
    email: address,
    outcome: "verify_requested",
    userId: data.user.id,
    ip,
    userAgent: agent,
  });

  // Consent lands on the contact row, which is what campaigns read. Best
  // effort: bookkeeping must never fail a sign-up.
  //
  // The public way (`writeContact`): a sign-up proves no address until it is
  // verified, so a known client keeps the name on file and only GAINS the
  // newsletter, never over an unsubscribe of hers (decided by the owner on
  // 2026-11-24); a new address is created with the first name given.
  if (newsletter) {
    const id = await writeContact(
      admin.database,
      {
        email: address,
        firstName: parsed.data.name?.trim().split(/\s+/)[0] || "",
        lastName: "",
        phone: null,
        language: null,
        gender: null,
        newsletter: true,
        whatsappMarketing: null,
      },
      "public",
    );
    if (!id) console.error("[signUp] could not record newsletter consent");
  }

  return {
    user: publicUser(data.user),
    // Accounts are born confirmed, so the form never meets a code step from
    // here. The flag stays because the form reads it.
    requireEmailVerification: false,
    error: null,
  };
}

export async function verifyEmail(email: string, otp: string) {
  const parsed = verifyEmailSchema.safeParse({ email, otp });
  if (!parsed.success) {
    return {
      user: null,
      error: {
        code: "invalid" as const,
        fields: parseErrors(verifyEmailSchema, { email, otp }),
      },
    };
  }

  const address = parsed.data.email;
  const ip = await clientIp();
  const agent = await userAgent();

  /**
   * The same six digits and the same million guesses as the reset, and it was
   * open for the same reason: nothing counted. Less valuable to reach — this
   * one verifies an address rather than choosing a password — but it is the
   * step that turns a registration into a live account, so it is worth no less
   * than five tries.
   */
  const attempt = await openAttempt({
    email: address,
    outcome: "verify_bad_code",
    ip,
    userAgent: agent,
  });
  const failures = (await codeFailures("verify", address)) - attempt.own;

  if (failures >= CODE_ATTEMPTS) {
    await attempt.settle("verify_throttled");
    return {
      user: null,
      error: { code: "throttled" as const, reason: "attempts" as const },
    };
  }

  await wait(backoffMs(failures));

  /**
   * Only an account whose address is NOT confirmed may be verified here. The
   * code signs the person in, and the Auth server's `type: "email"` check also
   * accepts a code from the recovery column: without this, a password-RESET
   * code typed here would open the account (a passwordless login that skips the
   * sign-in's lock counters, with a guess budget of its own). Anything else is
   * answered exactly as a wrong code, so the answer does not say whether an
   * address is confirmed, and the Auth server is not asked.
   */
  const eligibility = await findUnconfirmedAccount(address);
  if (eligibility.status === "unavailable") {
    await attempt.release();
    return { user: null, error: { code: "generic" as const } };
  }

  // `type: "email"` is the code of a magic link: the only code this flow ever
  // issues (`sendAccountCode("verify")`).
  const verified =
    eligibility.status === "unconfirmed"
      ? await createAuthClient().verifyOtp({
          email: address,
          token: parsed.data.otp,
          type: "email",
        })
      : null;
  const data = verified?.data;
  const error = verified?.error ?? null;

  if (!verified || error || !data?.user || !data.session) {
    // An outage or a rate limit of the Auth server is not a wrong code: it
    // must not spend one of the five.
    const failure = error ? classifyAuthError(error) : "rejected";
    if (failure === "transient" || failure === "rate_limited") {
      await attempt.release();
      return { user: null, error: { code: "generic" as const } };
    }

    await attempt.settle("verify_bad_code");

    const remaining = CODE_ATTEMPTS - (failures + 1);

    if (remaining <= 0) {
      return {
        user: null,
        error: { code: "throttled" as const, reason: "attempts" as const },
      };
    }

    return { user: null, error: { code: "bad_code" as const, remaining } };
  }

  await startSession(data.session);

  await attempt.settle("verify_success", data.user.id);

  return { user: publicUser(data.user), error: null };
}

/**
 * Who is signed in, resolved on the server.
 *
 * The browser cannot answer this: its client holds a token (it reads the
 * cookie) but never a user object. Here the cookie is already at hand, and the
 * answer comes from the Auth server (`getUser(token)`), so a revoked session
 * or a deleted account reads as signed out. The role rides along so the caller
 * does not need a second round-trip for it.
 */
export async function getSessionUser() {
  const client = await createInsForgeServerClient();
  if (!client.accessToken) return { user: null, role: null };

  const { data, error } = await client.auth.getUser(client.accessToken);
  if (error || !data?.user) return { user: null, role: null };

  const { data: profile } = await client.database
    .from("profiles")
    .select("role, preferred_language, full_name")
    .eq("id", data.user.id)
    .maybeSingle();

  const row = profile as {
    role?: string;
    preferred_language?: string;
    full_name?: string | null;
  } | null;

  // The name the account was created with, else the profile's: accounts that
  // came from the old backend carry their name in the profile only.
  const metadataName = data.user.user_metadata?.name;
  const name =
    (typeof metadataName === "string" && metadataName) ||
    row?.full_name ||
    undefined;

  return {
    user: {
      id: data.user.id,
      email: data.user.email ?? "",
      name,
    },
    role: row?.role ?? null,
    preferredLanguage: row?.preferred_language ?? null,
  };
}

export async function signOut() {
  const store = await cookies();
  let accessToken = store.get(ACCESS_TOKEN_COOKIE)?.value || null;
  const refreshToken = store.get(REFRESH_TOKEN_COOKIE)?.value || null;

  // The access cookie disappears when its token expires (an hour of idling),
  // and an expired token cannot name the session to end. With only the
  // refresh cookie left it is exchanged first, and the new token is the one
  // that revokes: the refresh token behind the cookie must stop working too,
  // not just vanish from this browser.
  if (!accessToken && refreshToken) {
    const renewed = await refreshSessionOnce(refreshToken);
    if (renewed.ok) accessToken = renewed.accessToken;
  }

  // Ends THIS session on the Auth server, so the refresh token behind the
  // cookie stops working too, and leaves the person's other devices signed in
  // (`local`; the admin call's default is every session of the user). Best
  // effort: the cookies are cleared whatever it says.
  if (accessToken) {
    try {
      const { error } = await getAdminClient().auth.admin.signOut(
        accessToken,
        "local",
      );
      if (error && !isSessionGone(error)) {
        console.error("[auth] sign-out not recorded by the Auth server:", {
          status: (error as { status?: number }).status,
        });
      }
    } catch (err) {
      console.error(
        "[auth] sign-out failed:",
        err instanceof Error ? err.message : "unknown",
      );
    }
  }

  clearSessionCookies(store, (name) => store.has(name));

  return { ok: true };
}

export async function resendVerificationEmail(email: string) {
  const parsed = forgotPasswordSchema.safeParse({ email });
  if (!parsed.success) {
    return { ok: false, code: "invalid" as const };
  }

  const address = parsed.data.email;
  const ip = await clientIp();
  const agent = await userAgent();

  const attempt = await openAttempt({
    email: address,
    outcome: "verify_requested",
    ip,
    userAgent: agent,
  });
  const [byAddress, byConnection] = await Promise.all([
    codeRequests("verify", address),
    codeRequestsFromIp("verify", ip),
  ]);

  if (
    byAddress - attempt.own >= CODE_REQUEST_LIMIT ||
    byConnection - attempt.own >= CODE_REQUEST_IP_LIMIT
  ) {
    await attempt.settle("verify_throttled");
    return {
      ok: false,
      code: "throttled" as const,
      reason: "requests" as const,
    };
  }

  // Sent after the response and only for an address that has an unconfirmed
  // account; everybody is told the same thing.
  await deliverAfterResponse(() => sendAccountCode("verify", address));

  return { ok: true, code: null };
}

export async function sendResetPasswordEmail(email: string) {
  const parsed = forgotPasswordSchema.safeParse({ email });
  if (!parsed.success) {
    return { ok: false, code: "invalid" as const };
  }

  const address = parsed.data.email;
  const ip = await clientIp();
  const agent = await userAgent();

  /**
   * The cheapest attack this site offers, and the only one that needs no
   * password at all: point the form at somebody's address and their inbox
   * fills up. Counted per address and per connection, because either alone is
   * trivial to walk around.
   */
  const attempt = await openAttempt({
    email: address,
    outcome: "reset_requested",
    ip,
    userAgent: agent,
  });
  const [byAddress, byConnection] = await Promise.all([
    codeRequests("reset", address),
    codeRequestsFromIp("reset", ip),
  ]);

  if (
    byAddress - attempt.own >= CODE_REQUEST_LIMIT ||
    byConnection - attempt.own >= CODE_REQUEST_IP_LIMIT
  ) {
    await attempt.settle("reset_throttled");
    return {
      ok: false,
      code: "throttled" as const,
      reason: "requests" as const,
    };
  }

  // Whether an address has an account behind it is not this form's to tell:
  // it asks for no password, so one request per address would otherwise hand
  // over the whole client list. Everybody is told the code is on its way, and
  // the email is sent after the answer so the time it takes is the same too.
  await deliverAfterResponse(() => sendAccountCode("reset", address));

  return { ok: true, code: null };
}

/**
 * Exchanges the emailed code and sets the new password in one call.
 *
 * The two steps were separate in the browser, which meant the short-lived
 * token from the first one travelled back down to the page. Keeping both on
 * the server means it never leaves.
 */
export async function resetPassword(
  email: string,
  otp: string,
  newPassword: string,
) {
  const parsed = resetPasswordSchema.safeParse({ email, otp, newPassword });
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        code: "invalid" as const,
        fields: parseErrors(resetPasswordSchema, { email, otp, newPassword }),
      },
    };
  }

  const address = parsed.data.email;
  const ip = await clientIp();
  const agent = await userAgent();

  /**
   * The one that matters most on this page.
   *
   * The code is six digits. Uncounted, a script walks the whole million and
   * ends up choosing somebody's password — a worse outcome than any number of
   * unwanted emails. Running out closes the reset until the window rolls over;
   * it does not lock the account, because this form needs no password and a
   * lock here would be a way to shut any client out at will.
   */
  const attempt = await openAttempt({
    email: address,
    outcome: "reset_bad_code",
    ip,
    userAgent: agent,
  });
  const failures = (await codeFailures("reset", address)) - attempt.own;

  if (failures >= CODE_ATTEMPTS) {
    await attempt.settle("reset_throttled");
    return {
      ok: false,
      error: { code: "throttled" as const, reason: "attempts" as const },
    };
  }

  // The same rising cost as the sign-in, paid before the code is checked.
  await wait(backoffMs(failures));

  // The code is checked by the Auth server (`verifyOtp`). It answers with a
  // short-lived session, which is used here and thrown away: it never reaches
  // the browser, and nothing signs the person in.
  const { data: verified, error: exchangeError } =
    await createAuthClient().verifyOtp({
      email: address,
      token: parsed.data.otp,
      type: "recovery",
    });

  if (exchangeError || !verified?.user) {
    // An outage or a rate limit of the Auth server is not a wrong code: it
    // must not spend one of the five.
    const failure = exchangeError
      ? classifyAuthError(exchangeError)
      : "rejected";
    if (failure === "transient" || failure === "rate_limited") {
      await attempt.release();
      return { ok: false, error: { code: "generic" as const } };
    }

    await attempt.settle("reset_bad_code");
    const remaining = CODE_ATTEMPTS - (failures + 1);

    // The last wrong code closes the reset rather than reporting "0 tries
    // left" beside a button that still looks willing.
    if (remaining <= 0) {
      return {
        ok: false,
        error: { code: "throttled" as const, reason: "attempts" as const },
      };
    }

    return { ok: false, error: { code: "bad_code" as const, remaining } };
  }

  const admin = getAdminClient().auth.admin;
  const { error: resetError } = await admin.updateUserById(verified.user.id, {
    password: parsed.data.newPassword,
  });

  if (resetError) {
    console.error("[auth] reset failed after the code was accepted:", {
      status: (resetError as { status?: number }).status,
      code: (resetError as { code?: string }).code,
    });
    await attempt.release();
    return { ok: false, error: { code: "generic" as const } };
  }

  // Somebody who reached the mailbox and chose a new password is usually
  // somebody who lost the old one, or fears somebody else has it: every
  // session of this account, the temporary one included, ends here. Best
  // effort; the password has already changed.
  if (verified.session?.access_token) {
    try {
      const { error } = await admin.signOut(
        verified.session.access_token,
        "global",
      );
      // The password change has usually ended every session already (GoTrue
      // does it), the temporary one included: finding it gone is the goal.
      if (error && !isSessionGone(error)) {
        console.error("[auth] sessions not revoked after a reset");
      }
    } catch {
      console.error("[auth] sessions not revoked after a reset");
    }
  }

  // The assistants connected to the account are doors of their own: ending the
  // sessions does not close them.
  await revokeAllConnections(verified.user.id);

  await attempt.settle("reset_success");

  // Somebody who reached the mailbox and set a new password has proved more
  // than the sign-in ever asks. Leaving the lock standing would send them
  // straight back to a door they had just opened.
  await clearLock(address);

  return { ok: true, error: null };
}
