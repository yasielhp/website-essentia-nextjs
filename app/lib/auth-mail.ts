import { after } from "next/server";
import { sendEmail } from "@/emails/send";
import {
  RESET_CODE_SUBJECT,
  VERIFY_CODE_SUBJECT,
  passwordResetCodeEmail,
  verificationCodeEmail,
} from "@/emails/templates/account-code";
import { getAdminClient } from "@/lib/insforge-admin";
import { findAccount } from "@/lib/auth-security";
import { findUnconfirmedAccount } from "@/lib/unconfirmed-account";
import { classifyAuthError } from "@/lib/auth-session";

/**
 * The account emails that carry a six-digit code: the reset and the
 * verification. SERVER ONLY, and not a `"use server"` module.
 *
 * Supabase Auth sends no email here (no SMTP is configured on it): the code is
 * asked of its admin API (`generateLink` returns `email_otp` and sends
 * nothing) and goes out through Resend with the project's own template, the way
 * the lock emails do. The person types the code into the page that asked for
 * it and the server checks it with `verifyOtp`; no link is involved.
 *
 * Never logs a code, a hashed token or a link.
 */

const SIX_DIGITS = /^\d{6}$/;

type Flow = "reset" | "verify";

type GeneratedUser = {
  user_metadata?: { name?: unknown; full_name?: unknown } | null;
} | null;

function nameFromMetadata(user: GeneratedUser): string {
  const meta = user?.user_metadata;
  for (const value of [meta?.name, meta?.full_name]) {
    if (typeof value === "string" && value.trim()) {
      return value.trim().split(/\s+/)[0] ?? "";
    }
  }
  return "";
}

/**
 * Asks Supabase Auth for a code and emails it. Never throws, and answers
 * nothing: the caller tells everybody the same thing whether an account
 * exists, so this must not show up in the response (it is run after it).
 */
export async function sendAccountCode(
  flow: Flow,
  address: string,
): Promise<void> {
  try {
    const admin = getAdminClient().auth.admin;

    // A verification code is only ever issued for an address that is NOT yet
    // confirmed (and `verifyEmail` only ever accepts one for such an address:
    // `findUnconfirmedAccount` is the one place that says which). It signs the
    // person in when typed, so a code for a confirmed account would be a
    // passwordless way in nobody asked for.
    let requestedFor: { name: string } | null = null;
    let account = flow === "reset" ? await findAccount(address) : null;

    if (flow === "verify") {
      const lookup = await findUnconfirmedAccount(address);
      if (lookup.status !== "unconfirmed") return;
      account = lookup.account;
      requestedFor = { name: account.name };
    }

    const { data, error } = await admin.generateLink(
      flow === "reset"
        ? { type: "recovery", email: address }
        : { type: "magiclink", email: address },
    );

    if (error || !data?.properties) {
      // An address with no account is the normal case for a reset: not an
      // error worth a line in the log.
      if (error && classifyAuthError(error) !== "rejected") {
        console.error(`[auth-mail] could not generate a ${flow} code:`, {
          status: (error as { status?: number }).status,
          code: (error as { code?: string }).code,
        });
      }
      return;
    }

    const code = data.properties.email_otp;
    // The form takes exactly six digits. A different length means the Auth
    // server's `GOTRUE_MAILER_OTP_LENGTH` is not 6: say so, send nothing.
    if (typeof code !== "string" || !SIX_DIGITS.test(code)) {
      console.error(
        `[auth-mail] the ${flow} code is not six digits: check GOTRUE_MAILER_OTP_LENGTH`,
      );
      return;
    }

    const locale = account?.locale ?? "en";
    const name =
      requestedFor?.name ||
      account?.name ||
      nameFromMetadata(data.user as GeneratedUser);

    const html =
      flow === "reset"
        ? passwordResetCodeEmail({ name, code, locale })
        : verificationCodeEmail({ name, code, locale });

    await sendEmail({
      to: address,
      subject: (flow === "reset" ? RESET_CODE_SUBJECT : VERIFY_CODE_SUBJECT)[
        locale
      ],
      html,
      // Never blind-copied: the office would receive every code, and a code is
      // the password of whoever holds it.
      blindCopy: false,
    });
  } catch (error) {
    console.error(
      `[auth-mail] ${flow} email failed:`,
      error instanceof Error ? error.message : "unknown",
    );
  }
}

/**
 * Runs `work` after the response has gone, when there is a request to hang it
 * on, so the time the answer takes does not depend on whether the address has
 * an account (an email to send is slower than nothing to do). Outside a
 * request (a test, a script) it simply waits for it.
 */
export async function deliverAfterResponse(
  work: () => Promise<void>,
): Promise<void> {
  const running = work().catch((error) => {
    console.error(
      "[auth-mail] background delivery failed:",
      error instanceof Error ? error.message : "unknown",
    );
  });
  try {
    after(running);
  } catch {
    await running;
  }
}
