import { z } from "zod";
import { deliverAfterResponse } from "@/lib/auth-mail";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { callerKey } from "@/lib/coupons/preview";
import { getAdminClient } from "@/lib/insforge-admin";
import { subscribeUnlessUnsubscribed } from "@/lib/newsletter";
import type { Visitor } from "@/lib/bookings/visitor";
import { pickPublicWindow, type PromoSnapshot } from "./public";
import {
  sendWelcomeCode,
  type WelcomeCodeSend,
  type WelcomeCodeSender,
} from "./welcome-code";

/**
 * The door a `capture` window sends its visitor's address through: it puts the
 * address on the newsletter and e-mails the coupon's code to it. SERVER ONLY;
 * the action `app/actions/promo-subscribe.ts` is a thin door onto
 * `subscribeFromWindowCore`.
 *
 * PUBLIC, because the window is: whoever is on the site can type an address,
 * and it may be somebody else's. So:
 *
 *  - THE BROWSER NAMES NOTHING BUT THE ADDRESS. It sends `{ email, consent,
 *    locale }`, strict: no code, no window, no coupon, no amount. The server
 *    picks the window itself from the SAME kept snapshot the route answers
 *    from (`pickPublicWindow`), and the code is the coupon that window names.
 *    With no capture window open now, nothing is written and nothing is sent
 *    (`unavailable`).
 *  - CONSENT is the box the visitor ticked, sent as `true` and checked here:
 *    the window itself says what she consents to. Without it nothing happens.
 *  - IT SAYS THE SAME TO EVERYBODY, AT THE SAME SPEED. The answer is decided
 *    BEFORE the address is looked at in the database: the input, the two
 *    brakes and the window (a read of the kept snapshot, which says nothing of
 *    any address, under a deadline of `SUBSCRIBE_DEADLINE_MS`). A good address
 *    then hears `{ ok: true }` at once, and the rest (the newsletter, the
 *    unsubscribe token, the e-mail) runs AFTER the answer
 *    (`deliverAfterResponse`), so neither the words nor the time of the answer
 *    say whether the address was new, was on the list, asked again, or had
 *    unsubscribed (that one stays off, as everywhere: `subscribeUnless
 *    Unsubscribed` never takes back an unsubscribe, and nothing is e-mailed to
 *    it). The price: a failure after the answer (the database or Resend down)
 *    is only logged, and the visitor, told it worked, gets no e-mail; she can
 *    ask again.
 *  - THE WORK AFTER THE ANSWER IS BOUNDED (`SUBSCRIBE_WORK_MS`): the function
 *    is held open for it at most that long, as the other doors that finish a
 *    write after their answer are.
 *  - TWO BRAKES, IN MEMORY (a brake, not a guarantee: each instance has its
 *    own, and a determined sender can go round it): per CALLER (`callerKey`,
 *    an IPv6 address counted as its /64; an answer of `rate_limited`) and per
 *    MAILBOX (silent: `{ ok: true }` and no e-mail). The mailbox is the
 *    address with its `+tag` taken off (every domain), and for Gmail also
 *    without dots and with `googlemail.com` read as `gmail.com`
 *    (`mailboxKey`): those spellings all land in one inbox, and without it
 *    each would be a fresh allowance to flood it. That form is ONLY the
 *    brake's key: the address subscribed and e-mailed is the one typed. The
 *    mailbox brake is counted when the work is HANDED OVER, before it runs, so
 *    a send that then fails still spends one of the day's tries (simple, and
 *    on the side of the inbox). A durable limit would need a column, which
 *    nobody has asked for.
 *  - The WHATSAPP side of her consent is never touched: this is the
 *    newsletter, by e-mail.
 *
 * An address is never logged, and neither is the code: this door's lines are
 * fixed words, and on its path the mailer prints a refused recipient masked
 * and the newsletter prints Resend's error without it (`log-address.ts`).
 */

/** Windows per caller: a few tries to get the address right, not a loop. */
export const CALLER_LIMIT = 5;
export const CALLER_WINDOW_MS = 10 * 60_000;
/** E-mails of a code to one mailbox in a day: a lost one can be asked for again, a stranger cannot be flooded. */
export const ADDRESS_LIMIT = 3;
export const ADDRESS_WINDOW_MS = 24 * 60 * 60_000;
/** The longest the ANSWER waits for the window (the other public doors' 3 s): late is `failed`. */
export const SUBSCRIBE_DEADLINE_MS = 3_000;
/** The longest the work after the answer holds the function open. */
export const SUBSCRIBE_WORK_MS = 10_000;

const callerBrake = createRateLimiter({
  max: CALLER_LIMIT,
  windowMs: CALLER_WINDOW_MS,
});
const addressBrake = createRateLimiter({
  max: ADDRESS_LIMIT,
  windowMs: ADDRESS_WINDOW_MS,
});

const inputSchema = z.strictObject({
  email: z.string().trim().toLowerCase().max(160).pipe(z.email()),
  consent: z.literal(true),
  locale: z.enum(["es", "en"]),
});

/** The domains whose local part ignores dots: one Gmail inbox. */
const GMAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com",
  "googlemail.com",
]);

/**
 * The INBOX an address lands in, as the mailbox brake counts it (and for
 * nothing else): lower case (the schema already made it so), the `+tag` of the
 * local part taken off for every domain, and for Gmail the dots taken out and
 * `googlemail.com` read as `gmail.com`. `ana+1@gmail.com`, `a.na@gmail.com`
 * and `ana@googlemail.com` are all `ana@gmail.com`; `a.na@example.test` stays
 * itself (elsewhere a dot may be another person). Never the address that is
 * stored or written to.
 */
export function mailboxKey(email: string): string {
  const address = email.trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at <= 0) return address;
  let local = address.slice(0, at);
  let domain = address.slice(at + 1);
  const plus = local.indexOf("+");
  if (plus >= 0) local = local.slice(0, plus);
  if (GMAIL_DOMAINS.has(domain)) {
    domain = "gmail.com";
    local = local.replaceAll(".", "");
  }
  return `${local}@${domain}`;
}

export type WindowSubscribeReply =
  | { ok: true }
  | {
      ok: false;
      error: "invalid" | "rate_limited" | "unavailable" | "failed";
    };

/** What a test may stand in for. The action passes the visitor and nothing else. */
export type WindowSubscribeDeps = {
  visitor: Visitor;
  load?: () => Promise<PromoSnapshot>;
  now?: () => Date;
  subscribe?: (
    email: string,
  ) => Promise<{ ok: boolean; error?: string; skipped?: boolean }>;
  readToken?: (email: string) => Promise<string | null>;
  send?: WelcomeCodeSender;
  deliver?: (work: () => Promise<void>) => Promise<void>;
  /** The answer's deadline for the window (`SUBSCRIBE_DEADLINE_MS`). */
  deadlineMs?: number;
  /** The bound on the work after the answer (`SUBSCRIBE_WORK_MS`). */
  workMs?: number;
};

/**
 * The snapshot the route answers from, loaded when it is first needed (not at
 * import): the module builds its cache when it is evaluated, and a test of the
 * route, which puts its own cache in place, must be the first to evaluate it.
 */
async function keptSnapshot(): Promise<PromoSnapshot> {
  return (await import("./kept-snapshot")).keptPromoSnapshot();
}

/** The unsubscribe token of an address's contact, or null when it cannot be read. */
async function readUnsubscribeToken(email: string): Promise<string | null> {
  try {
    const { data, error } = await getAdminClient()
      .database.from("contacts")
      .select("unsubscribe_token")
      .eq("email", email)
      .maybeSingle();
    if (error) return null;
    const token = (data as { unsubscribe_token: string | null } | null)
      ?.unsubscribe_token;
    return typeof token === "string" && token !== "" ? token : null;
  } catch {
    return null;
  }
}

/** What `within` answers when the time ran out first. */
const LATE = Symbol("late");

/** `work`, or `LATE` once `ms` have passed; the timer never outlives the race. */
async function within<T>(
  work: Promise<T>,
  ms: number,
): Promise<T | typeof LATE> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<typeof LATE>((resolve) => {
        timer = setTimeout(() => resolve(LATE), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The work after the answer: subscribe (unless she unsubscribed), read her
 * unsubscribe token, send the code. Each failure is a fixed line in the log,
 * never the address or the code (an error's own words may quote either), and
 * nothing here throws.
 */
async function subscribeAndSend(
  deps: WindowSubscribeDeps,
  send: Omit<WelcomeCodeSend, "unsubscribeToken">,
): Promise<void> {
  try {
    const subscribed = await (deps.subscribe ?? subscribeUnlessUnsubscribed)(
      send.to,
    );
    if (!subscribed.ok) {
      console.error("[promo-subscribe] the address could not be subscribed");
      return;
    }
    // Somebody who unsubscribed stays off, and gets nothing.
    if (subscribed.skipped) return;

    // The e-mail always carries the way to leave the list: no token, no e-mail.
    const token = await (deps.readToken ?? readUnsubscribeToken)(send.to);
    if (token === null) {
      console.error("[promo-subscribe] no unsubscribe token for the address");
      return;
    }
    await (deps.send ?? sendWelcomeCode)({ ...send, unsubscribeToken: token });
  } catch {
    console.error("[promo-subscribe] the subscription failed");
  }
}

export async function subscribeFromWindowCore(
  input: unknown,
  deps: WindowSubscribeDeps,
): Promise<WindowSubscribeReply> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { email, locale } = parsed.data;

  // Per CALLER (an IPv6 address as its /64); no address to count (no proxy in
  // front: development) means no limit, as in the other public doors.
  const caller = callerKey(deps.visitor.ip);
  if (caller !== null && !callerBrake.take(caller)) {
    return { ok: false, error: "rate_limited" };
  }

  // The window and its coupon: the server's, from what the route answers
  // from, within the answer's deadline.
  let picked: ReturnType<typeof pickPublicWindow>;
  try {
    const snapshot = await within(
      (deps.load ?? keptSnapshot)(),
      deps.deadlineMs ?? SUBSCRIBE_DEADLINE_MS,
    );
    if (snapshot === LATE) {
      console.error("[promo-subscribe] the window was not read in time");
      return { ok: false, error: "failed" };
    }
    picked = pickPublicWindow(
      snapshot,
      locale,
      (deps.now ?? (() => new Date()))(),
    );
  } catch {
    console.error("[promo-subscribe] the window could not be read");
    return { ok: false, error: "failed" };
  }
  const code = picked?.entry.setting.couponCode ?? null;
  const discount = picked?.reply.discount ?? null;
  if (
    !picked ||
    picked.reply.kind !== "capture" ||
    code === null ||
    discount === null
  ) {
    return { ok: false, error: "unavailable" };
  }

  // Per MAILBOX, silently: the answer is the same, and nothing is handed over.
  // Counted here, as the work is handed over (see the header).
  if (!addressBrake.take(mailboxKey(email))) return { ok: true };

  const workMs = deps.workMs ?? SUBSCRIBE_WORK_MS;
  await (deps.deliver ?? deliverAfterResponse)(async () => {
    const done = await within(
      subscribeAndSend(deps, { to: email, locale, code, discount }),
      workMs,
    );
    if (done === LATE) {
      console.error("[promo-subscribe] the subscription ran out of time");
    }
  });
  return { ok: true };
}
