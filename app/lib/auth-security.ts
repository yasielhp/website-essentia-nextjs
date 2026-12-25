import { headers } from "next/headers";
import { getAdminClient } from "@/lib/insforge-admin";

/**
 * The counting half of the login.
 *
 * SERVER ONLY, and deliberately **not** a `"use server"` module: every export
 * of one is a public HTTP endpoint, and `clearLock` would then be a way for
 * anybody to open any account they had just shut.
 *
 * The rules live here as constants rather than as numbers buried in the flow,
 * because they are the whole design and somebody will want to argue with them:
 *
 *   five failures in fifteen minutes shut the account for thirty,
 *   twenty failures from one connection in fifteen minutes shut the door,
 *   and the third, fourth and fifth attempts each cost the caller some time.
 */

/** Failures against one address before it is locked. */
export const LOCK_THRESHOLD = 5;
/** How far back either counter looks. */
export const WINDOW_MINUTES = 15;
/** Failures from one IP inside that window before it is refused outright. */
export const IP_CEILING = 20;
/** How long a lock stands if nobody follows the link. */
export const LOCK_MINUTES = 30;

/**
 * Codes asked for by one address inside the window.
 *
 * Three is generous for somebody who genuinely lost their password and mean
 * for anybody using the form to bury a client's inbox — which needs no
 * password at all, and so is the cheapest attack the site offers.
 */
export const CODE_REQUEST_LIMIT = 3;
/** The same from one connection, across every address it tries. */
export const CODE_REQUEST_IP_LIMIT = 10;
/**
 * Wrong codes before the flow is refused for the rest of the window.
 *
 * The code is six digits. Left uncounted, a script walks the whole million —
 * which for the reset means choosing somebody's password, and is why this
 * matters more than the flood of emails above it.
 *
 * Running out does **not** lock the account: neither form needs a password, so
 * a lock here would be a way to shut any client out by typing wrong codes at
 * them. It only closes that flow until the window rolls over.
 */
export const CODE_ATTEMPTS = 5;
/** New accounts one connection may open inside the window. */
export const SIGNUP_IP_LIMIT = 5;

/**
 * The two flows that email a six-digit code.
 *
 * They are the same policy with different rows, so they share the numbers
 * above and the functions below, and differ only in which outcomes they write
 * — separate budgets, one set of rules. Adding a third means adding a line.
 */
export type CodeFlow = "reset" | "verify";

const FLOW: Record<
  CodeFlow,
  { requested: AuthOutcome; badCode: AuthOutcome; success: AuthOutcome }
> = {
  reset: {
    requested: "reset_requested",
    badCode: "reset_bad_code",
    success: "reset_success",
  },
  verify: {
    requested: "verify_requested",
    badCode: "verify_bad_code",
    success: "verify_success",
  },
};

export const flowOutcomes = (flow: CodeFlow) => FLOW[flow];

/**
 * What the sign-in tells the browser when it refuses.
 *
 * A code, never the SDK's own sentence: the screen is bilingual, and the
 * wording belongs in `messages/` where it can be translated and changed
 * without touching an action. It also stops Insforge's internal phrasing from
 * reaching a client's screen.
 *
 * Declared here rather than in `app/actions/auth.ts` because a `"use server"`
 * module that exports a type compiles fine and then crashes at runtime.
 */
export type SignInError =
  | { code: "invalid"; fields: { email?: string; password?: string } }
  | { code: "bad_credentials"; remaining: number }
  | { code: "locked" }
  | { code: "ip_rate_limited" }
  | { code: "unverified" }
  | { code: "generic" };

/**
 * What a six-digit-code flow tells the browser when it refuses.
 *
 * Shared by the password reset and the sign-up verification, which are the
 * same shape twice: ask for a code, type it in, get it wrong.
 *
 * Same reasoning as `SignInError`: a code, not a sentence, so the wording can
 * live in `messages/` in both languages.
 */
export type CodeError =
  | {
      code: "invalid";
      fields: { email?: string; otp?: string; newPassword?: string };
    }
  | { code: "bad_code"; remaining: number }
  /**
   * Two different walls, and telling them apart matters: "wait before asking
   * for another code" is useless advice to somebody whose codes keep coming
   * out wrong, and it is the only advice that helps somebody who has asked
   * three times in ten minutes.
   */
  | { code: "throttled"; reason: "requests" | "attempts" }
  | { code: "generic" };

/**
 * What creating an account tells the browser when it refuses.
 *
 * `email_taken` is the one failure worth naming: it is not an error so much as
 * somebody who should be signing in instead, and the screen can say so.
 */
export type SignUpError =
  | {
      code: "invalid";
      fields: { email?: string; password?: string; name?: string };
    }
  | { code: "throttled" }
  | { code: "email_taken" }
  | { code: "generic" };

export type AuthOutcome =
  // Signing in.
  | "success"
  | "bad_password"
  | "unknown_email"
  | "locked"
  | "rate_limited"
  | "unlocked"
  // Resetting a password.
  | "reset_requested"
  | "reset_bad_code"
  | "reset_success"
  | "reset_throttled"
  // Verifying a new account's address.
  | "verify_requested"
  | "verify_bad_code"
  | "verify_success"
  | "verify_throttled"
  // Creating one.
  | "signup_attempt"
  | "signup_throttled";

/** The two outcomes that mean somebody guessed a password wrong. */
const GUESSES: AuthOutcome[] = ["bad_password", "unknown_email"];

/**
 * How long the caller waits before the password is even checked.
 *
 * Indexed by failures already on record. The first two attempts are free —
 * people mistype — and the wait then grows fast enough that a script gets
 * fifteen seconds of nothing for its last three guesses.
 */
const BACKOFF_MS = [0, 0, 2000, 5000, 8000];

export function backoffMs(failures: number): number {
  return BACKOFF_MS[Math.min(failures, BACKOFF_MS.length - 1)] ?? 0;
}

export function wait(ms: number): Promise<void> {
  return ms > 0
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();
}

function windowStart(): string {
  return new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString();
}

/**
 * The caller's address, as far as the proxy in front will say.
 *
 * `x-forwarded-for` is a list appended to by every hop; the client sits at the
 * head. It is trivially forged by the client itself, but Vercel rewrites the
 * header rather than extending it, so the first entry is the connection Vercel
 * actually accepted. Null in local development, where there is no proxy and no
 * ceiling worth enforcing.
 */
export async function clientIp(): Promise<string | null> {
  const list = (await headers()).get("x-forwarded-for");
  const first = list?.split(",")[0]?.trim();
  if (!first) return null;

  // The column is `inet`, so a malformed value would take the whole audit row
  // down with it. Anything that is not plainly an address is dropped instead.
  const looksLikeAddress = /^[0-9a-fA-F:.]+$/.test(first) && first.length <= 45;
  return looksLikeAddress ? first : null;
}

export async function userAgent(): Promise<string | null> {
  return (await headers()).get("user-agent")?.slice(0, 400) ?? null;
}

/**
 * Adds one line to the trail.
 *
 * Never throws, for the same reason `recordBookingEvent` does not: a sign-in
 * that fails because its own log could not be written would be the worse
 * outcome. Every caller can await this without a `try`.
 */
export async function recordAuthEvent(input: {
  email: string;
  outcome: AuthOutcome;
  userId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  try {
    const { error } = await getAdminClient()
      .database.from("auth_events")
      .insert([
        {
          email: input.email,
          user_id: input.userId ?? null,
          ip: input.ip ?? null,
          user_agent: input.userAgent ?? null,
          outcome: input.outcome,
        },
      ]);

    // The SDK reports a refused write as a value, not an exception, so the
    // catch below never sees one. Silence here would disarm the counter as
    // well as the audit, because the counter reads these very rows.
    if (error) console.error("[auth-security] event insert refused:", error);
  } catch (err) {
    console.error("[auth-security] could not record event:", err);
  }
}

/** An attempt already on the trail, waiting to be told how it ended. */
export type Attempt = {
  /** 1 when its own row is among the ones the counters below will count. */
  own: 0 | 1;
  /** Says how it ended. */
  settle: (outcome: AuthOutcome, userId?: string | null) => Promise<void>;
  /** Takes it back: what happened was not the caller's to pay for. */
  release: () => Promise<void>;
};

/**
 * Spends an attempt BEFORE the password or the code is checked.
 *
 * Counting first and writing the failure afterwards let any number of requests
 * sent at once all read the same count and all pass. Written first, each one
 * finds itself and everybody ahead of it: of any number at once, no more than
 * the limit go on. `outcome` is the failure it will be if nobody settles it.
 *
 * Never throws. If the row cannot be written the attempt goes on uncounted
 * (`own: 0`), as every other counter here fails open.
 */
export async function openAttempt(input: {
  email: string;
  outcome: AuthOutcome;
  ip: string | null;
  userAgent: string | null;
}): Promise<Attempt> {
  let id: string | null = null;
  try {
    const { data, error } = await getAdminClient()
      .database.from("auth_events")
      .insert([
        {
          email: input.email,
          user_id: null,
          ip: input.ip,
          user_agent: input.userAgent,
          outcome: input.outcome,
        },
      ])
      .select("id")
      .single();
    if (error) console.error("[auth-security] attempt refused:", error);
    id = (data as { id: string } | null)?.id ?? null;
  } catch (err) {
    console.error("[auth-security] could not open the attempt:", err);
  }

  return {
    own: id === null ? 0 : 1,
    async settle(outcome, userId = null) {
      if (id === null) {
        await recordAuthEvent({ ...input, outcome, userId });
        return;
      }
      try {
        const { error } = await getAdminClient()
          .database.from("auth_events")
          .update({ outcome, user_id: userId })
          .eq("id", id);
        if (error) console.error("[auth-security] settle refused:", error);
      } catch (err) {
        console.error("[auth-security] could not settle the attempt:", err);
      }
    },
    async release() {
      if (id === null) return;
      try {
        const { error } = await getAdminClient()
          .database.from("auth_events")
          .delete()
          .eq("id", id);
        if (error) console.error("[auth-security] release refused:", error);
      } catch (err) {
        console.error("[auth-security] could not release the attempt:", err);
      }
    },
  };
}

/**
 * How many of `counted` sit in the window, stopping at the newest `clearedBy`.
 *
 * Four questions turned out to be one: failed sign-ins for an address, failed
 * sign-ins from a connection, reset codes asked for, and reset codes typed
 * wrong. They differ only in which column they key on, which outcomes they
 * count, and which outcome wipes the slate — so they are one function with
 * three arguments rather than four near-copies drifting apart.
 *
 * `clearedBy` is what makes a success forgiving without erasing anything: the
 * walk stops at the newest one instead of deleting what came before it, so the
 * trail keeps the failures the counter has forgiven.
 *
 * Only those outcomes are read: a caller can write any number of the others
 * (a refusal writes one), and they would push the failures out of `scan`.
 *
 * Fails open — returns zero — when the table cannot be read. A database that
 * is down must not lock everybody out, and the password or the code still has
 * to be right, so this loosens a rate limit rather than the check itself.
 */
async function countRecent({
  column,
  value,
  counted,
  clearedBy = [],
  scan = 50,
}: {
  column: "email" | "ip";
  value: string;
  counted: AuthOutcome[];
  clearedBy?: AuthOutcome[];
  /** How far back to look. Comfortably above any ceiling that reads it. */
  scan?: number;
}): Promise<number> {
  try {
    const { data, error } = await getAdminClient()
      .database.from("auth_events")
      .select("outcome")
      .eq(column, value)
      .in("outcome", [...counted, ...clearedBy])
      .gte("created_at", windowStart())
      .order("created_at", { ascending: false })
      .limit(scan);

    if (error) {
      console.error("[auth-security] count refused:", error);
      return 0;
    }

    let total = 0;
    for (const row of (data ?? []) as { outcome: AuthOutcome }[]) {
      if (clearedBy.includes(row.outcome)) break;
      if (counted.includes(row.outcome)) total += 1;
    }
    return total;
  } catch (err) {
    console.error("[auth-security] could not count:", err);
    return 0;
  }
}

/** Failed sign-ins against one address since it last succeeded. */
export async function accountFailures(email: string): Promise<number> {
  return countRecent({
    column: "email",
    value: email,
    counted: GUESSES,
    // A completed reset forgives them too: somebody who proved they hold the
    // mailbox and set a new password should not meet a lock earned by the old
    // one on their very first try. Neither should somebody who has just opened
    // the lock with the link of the notice.
    clearedBy: ["success", "reset_success", "unlocked"],
  });
}

/**
 * Whether this connection has already spent its sign-in allowance. `own` is
 * the caller's own attempt, already on the trail.
 */
export async function ipOverCeiling(
  ip: string | null,
  own = 0,
): Promise<boolean> {
  if (!ip) return false;
  const failures = await countRecent({
    column: "ip",
    value: ip,
    counted: GUESSES,
    scan: 200,
  });
  return failures - own >= IP_CEILING;
}

/** Codes of this kind the address has asked for inside the window. */
export async function codeRequests(
  flow: CodeFlow,
  email: string,
): Promise<number> {
  return countRecent({
    column: "email",
    value: email,
    counted: [FLOW[flow].requested],
  });
}

/** The same from this connection, whatever address it named. */
export async function codeRequestsFromIp(
  flow: CodeFlow,
  ip: string | null,
): Promise<number> {
  if (!ip) return 0;
  return countRecent({
    column: "ip",
    value: ip,
    counted: [FLOW[flow].requested],
    scan: 200,
  });
}

/** Wrong codes typed for this address since the flow last succeeded. */
export async function codeFailures(
  flow: CodeFlow,
  email: string,
): Promise<number> {
  return countRecent({
    column: "email",
    value: email,
    counted: [FLOW[flow].badCode],
    clearedBy: [FLOW[flow].success],
  });
}

/** New accounts opened from this connection inside the window. */
export async function signupsFromIp(ip: string | null): Promise<number> {
  if (!ip) return 0;
  return countRecent({
    column: "ip",
    value: ip,
    counted: ["signup_attempt"],
    scan: 200,
  });
}

export type AccountLock = {
  email: string;
  expires_at: string;
  unlock_token: string;
  attempts: number;
};

/**
 * The lock standing against this address right now, if any.
 *
 * An expired one is deleted on the way past rather than left to accumulate:
 * this is the only read that ever visits the row, so it is the only place that
 * can notice the thirty minutes are up.
 */
export async function activeLock(email: string): Promise<AccountLock | null> {
  try {
    const db = getAdminClient().database;
    const { data, error } = await db
      .from("account_locks")
      .select("email, expires_at, unlock_token, attempts, unlocked_at")
      .eq("email", email)
      .maybeSingle();

    if (error || !data) return null;

    const row = data as AccountLock & { unlocked_at: string | null };
    if (row.unlocked_at) return null;

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await db.from("account_locks").delete().eq("email", email);
      return null;
    }

    return row;
  } catch (err) {
    // Fail open, as above.
    console.error("[auth-security] could not read lock:", err);
    return null;
  }
}

/** Opens the account again. Called on a correct password and on the link. */
export async function clearLock(email: string): Promise<void> {
  try {
    await getAdminClient()
      .database.from("account_locks")
      .delete()
      .eq("email", email);
  } catch (err) {
    console.error("[auth-security] could not clear lock:", err);
  }
}

/**
 * Shuts the account and mints the token that opens it.
 *
 * The row is replaced rather than updated, so a second lock on the same
 * address always carries a fresh token: reusing the old one would keep a link
 * from an earlier email alive long after it should have died.
 */
export async function createLock(
  email: string,
  attempts: number,
): Promise<AccountLock | null> {
  try {
    const db = getAdminClient().database;
    await db.from("account_locks").delete().eq("email", email);

    const { data, error } = await db
      .from("account_locks")
      .insert([
        {
          email,
          expires_at: new Date(
            Date.now() + LOCK_MINUTES * 60_000,
          ).toISOString(),
          attempts,
        },
      ])
      .select("email, expires_at, unlock_token, attempts")
      .maybeSingle();

    if (error || !data) {
      console.error("[auth-security] lock insert refused:", error);
      return null;
    }

    return data as AccountLock;
  } catch (err) {
    console.error("[auth-security] could not create lock:", err);
    return null;
  }
}

/**
 * Burns the token from the email and opens the account.
 *
 * Single use: `unlocked_at` is what spends it, and the row is kept afterwards
 * so a second visit to the same link can say "already used" rather than
 * "never existed" — the difference between a stale bookmark and a forgery.
 */
export async function consumeUnlockToken(
  token: string,
): Promise<
  | { status: "unlocked"; email: string }
  | { status: "expired"; email: string }
  | { status: "invalid" }
> {
  try {
    const db = getAdminClient().database;
    const { data, error } = await db
      .from("account_locks")
      .select("email, expires_at, unlocked_at")
      .eq("unlock_token", token)
      .maybeSingle();

    if (error || !data) return { status: "invalid" };

    const row = data as {
      email: string;
      expires_at: string;
      unlocked_at: string | null;
    };

    if (row.unlocked_at) return { status: "invalid" };

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await db.from("account_locks").delete().eq("email", row.email);
      return { status: "expired", email: row.email };
    }

    const { error: updateError } = await db
      .from("account_locks")
      .update({ unlocked_at: new Date().toISOString() })
      .eq("unlock_token", token);

    if (updateError) {
      console.error("[auth-security] unlock refused:", updateError);
      return { status: "invalid" };
    }

    return { status: "unlocked", email: row.email };
  } catch (err) {
    console.error("[auth-security] could not consume token:", err);
    return { status: "invalid" };
  }
}

/**
 * Who owns this address, if anybody.
 *
 * Only ever used to tell `bad_password` from `unknown_email` in the trail and
 * to find out where to send the lock notice. The caller sees the same answer
 * either way.
 */
export type Account = {
  id: string;
  email: string;
  name: string;
  locale: "en" | "es";
};

export async function findAccount(email: string): Promise<Account | null> {
  try {
    const { data, error } = await getAdminClient()
      .database.from("profiles")
      .select("id, email, first_name, full_name, preferred_language")
      .eq("email", email)
      .maybeSingle();

    if (error || !data) return null;

    const row = data as {
      id: string;
      email: string | null;
      first_name: string | null;
      full_name: string | null;
      preferred_language: string | null;
    };

    return {
      id: row.id,
      // The lookup was by address, so it is never null in practice; the
      // fallback exists so a half-filled profile cannot send an email to
      // "null".
      email: row.email ?? email,
      // A first name if there is one — the emails address people directly and
      // a full legal name reads like a letter from a bank.
      name: row.first_name ?? row.full_name ?? "",
      locale: row.preferred_language === "es" ? "es" : "en",
    };
  } catch {
    return null;
  }
}

/** How long the trail is kept before it is swept. */
const RETENTION_DAYS = 90;

/**
 * Drops the old end of the trail.
 *
 * `auth_events` gains a row per attempt and is never otherwise deleted from,
 * so left alone it grows without bound — and the two counters read it, so a
 * table that grows forever is a login that gets slower forever. Ninety days is
 * long enough to investigate an incident somebody noticed late and short
 * enough that addresses and IPs are not kept for their own sake.
 *
 * Never throws: a sweep that fails is a table that is too big, not a login
 * that is broken.
 */
export async function pruneAuthEvents(): Promise<void> {
  try {
    const cutoff = new Date(
      Date.now() - RETENTION_DAYS * 24 * 3_600_000,
    ).toISOString();

    const { error } = await getAdminClient()
      .database.from("auth_events")
      .delete()
      .lt("created_at", cutoff);

    if (error) console.error("[auth-security] prune refused:", error);
  } catch (err) {
    console.error("[auth-security] could not prune:", err);
  }
}
