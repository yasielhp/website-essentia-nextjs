import { z } from "zod";
import { deliverAfterResponse } from "@/lib/auth-mail";
import { createRateLimiter } from "@/lib/campaigns/rate-limit";
import { getAdminClient } from "@/lib/insforge-admin";
import { subscribeUnlessUnsubscribed } from "@/lib/newsletter";
import type { Visitor } from "@/lib/bookings/visitor";
import { pickPublicWindow, type PromoSnapshot } from "./public";
import { sendWelcomeCode, type WelcomeCodeSender } from "./welcome-code";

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
 *  - IT SAYS THE SAME TO EVERYBODY. A good address answers `{ ok: true }`
 *    whether it was new, was already on the list, asked again a minute ago, or
 *    had unsubscribed (that one stays off, as everywhere: `subscribeUnless
 *    Unsubscribed` never takes back an unsubscribe, and nothing is e-mailed to
 *    it), so the window tells a stranger nothing about an address.
 *  - TWO BRAKES, IN MEMORY (a brake, not a guarantee: each instance has its
 *    own, and a determined sender can go round it): per CALLER (an answer of
 *    `rate_limited`) and per ADDRESS (silent: `{ ok: true }` and no second
 *    e-mail). A durable per-address limit would need a column, which nobody has
 *    asked for.
 *  - THE E-MAIL IS SENT AFTER THE ANSWER (`deliverAfterResponse`), so how long
 *    the answer takes does not say whether anything was sent. The WHATSAPP
 *    marketing consent is never touched: this is the newsletter, by e-mail.
 *
 * An address is never logged, and neither is the code.
 */

/** Windows per caller: a few tries to get the address right, not a loop. */
export const CALLER_LIMIT = 5;
export const CALLER_WINDOW_MS = 10 * 60_000;
/** E-mails of a code to one address in a day: a lost one can be asked for again, a stranger cannot be flooded. */
export const ADDRESS_LIMIT = 3;
export const ADDRESS_WINDOW_MS = 24 * 60 * 60_000;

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

export async function subscribeFromWindowCore(
  input: unknown,
  deps: WindowSubscribeDeps,
): Promise<WindowSubscribeReply> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { email, locale } = parsed.data;

  // Per CALLER; no address to count (no proxy in front: development) means no
  // limit, as in the other public doors.
  if (deps.visitor.ip && !callerBrake.take(deps.visitor.ip)) {
    return { ok: false, error: "rate_limited" };
  }

  // The window and its coupon: the server's, from what the route answers from.
  let picked: ReturnType<typeof pickPublicWindow>;
  try {
    picked = pickPublicWindow(
      await (deps.load ?? keptSnapshot)(),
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

  // Per ADDRESS, silently: the answer is the same, and no second e-mail goes.
  if (!addressBrake.take(email)) return { ok: true };

  const subscribed = await (deps.subscribe ?? subscribeUnlessUnsubscribed)(
    email,
  );
  if (!subscribed.ok) {
    console.error("[promo-subscribe] the address could not be subscribed");
    return { ok: false, error: "failed" };
  }
  // Somebody who unsubscribed stays off, and gets nothing: the same answer.
  if (subscribed.skipped) return { ok: true };

  // The e-mail always carries the way to leave the list: no token, no e-mail.
  const token = await (deps.readToken ?? readUnsubscribeToken)(email);
  if (token === null) {
    console.error("[promo-subscribe] no unsubscribe token for the address");
    return { ok: false, error: "failed" };
  }

  const send = deps.send ?? sendWelcomeCode;
  await (deps.deliver ?? deliverAfterResponse)(async () => {
    await send({
      to: email,
      locale,
      code,
      discount,
      unsubscribeToken: token,
    });
  });
  return { ok: true };
}
