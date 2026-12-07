import type { getAdminClient } from "@/lib/insforge-admin";
import { readWelcomeSetting } from "@/lib/settings/app-settings";
import {
  isWhatsAppConfigured,
  sendTextMessage,
  type TextSend,
  type TextSendResult,
} from "@/lib/whatsapp/client";
import { UNCONFIRMED_MARK } from "@/lib/whatsapp/inbox/delivery";
import { afterResponse } from "@/lib/whatsapp/inbox/media";
import { cleanLine } from "@/lib/whatsapp/inbox/plain-text";
import { withinDeadline } from "@/lib/whatsapp/inbox/store";
import {
  isFirstOrAfterSilence,
  isWelcomeKind,
  mayClaimWelcome,
  welcomeBody,
  welcomeLocaleOf,
  type WelcomeCandidate,
  type WelcomeSetting,
} from "@/lib/whatsapp/inbox/welcome-rules";
import { isOptOutText } from "@/lib/whatsapp/optout-words";
import { toCampaignPhone } from "@/lib/whatsapp/phone";
import { loggable } from "@/lib/whatsapp/safe-log";
import { loadSuppressedPhones } from "@/lib/whatsapp/suppression";

/**
 * The automatic welcome of the WhatsApp inbox: the first time a number writes
 * to the centre, or after a long silence, the inbox answers ONCE with the text
 * an administrator wrote in Settings (`welcome-rules.ts` has the rules and
 * says why it is not the assistant).
 *
 * SERVER ONLY. The webhook hands in its own database client and runs this
 * AFTER it has answered Meta (`scheduleWelcomes`, `after()`), inside a
 * deadline of its own and a try/catch: whatever happens here, the 200, the
 * storing of the messages and the delivery states are not touched. NOTHING
 * here throws.
 *
 * WHAT IT IS CAREFUL ABOUT, in the order it asks (the first "no" ends it, and
 * everything that cannot be read is a "no", never a guess):
 *
 *  1. SWITCHED ON, with a text in her language (`welcomeBody`): an empty text
 *     sends nothing, and a Spanish text is never sent to somebody who writes in
 *     English. Read once per payload; a setting that cannot be read is off.
 *  2. A MESSAGE THAT EARNS ONE (`isWelcomeKind`: what a person writes or
 *     sends; not a reaction, a button reply or a message we cannot read) and
 *     that is not a STOP or a BAJA, in its own words (the webhook has already
 *     written the number on the STOP list, and the list is read next, but an
 *     opt-out that failed to be recorded must not be welcomed).
 *  3. A NUMBER THAT MAY BE WRITTEN TO: not on the STOP list, which is kept by
 *     NUMBER and is the real barrier (a conversation is linked to a contact
 *     only when exactly one has the number), and its contact, when there is
 *     one, has not opted out. A STOP list or a contact that cannot be read ends
 *     it. A person who said BAJA gets no automatic message at all; the team
 *     may still answer her by hand, because a person decides that.
 *  4. THE TEAM'S CONVERSATION (`handler = 'team'`).
 *  5. THE SILENCE (`isFirstOrAfterSilence`): no message of the conversation
 *     BEFORE this one, in either direction, within `WELCOME_AFTER_SILENCE_DAYS`
 *     (a reaction does not count). Looked for among messages older than this
 *     one, not "the latest one", so the first of a burst is welcomed and the
 *     rest are not.
 *  6. THE CLAIM, once: `welcomed_at` is stamped by one conditional update
 *     (compare and set) BEFORE the message is written or sent, so two webhooks
 *     processing messages of one number at once cannot both send it. If the
 *     column does not exist yet (the migration is applied by hand) the update
 *     fails and NOTHING is sent. The claim is given back only when Meta
 *     explicitly refused the message (or nothing was written), so that
 *     `welcomed_at` tells the truth: no welcome went out. (It is not retried by
 *     itself: her next message is no longer the first of the conversation, and
 *     the team answers by hand.) When the outcome is unknown the claim is
 *     kept: a second welcome is worse than a missing one, and a message that
 *     may or may not have gone out is NEVER sent again by itself.
 *
 * THE WELCOME IS NOT AN ANSWER. The row is written (`author: 'system'`, a
 * text, `sending` before it leaves and closed by one update after), but the
 * conversation itself is left alone but for the claim: its unread mark, its
 * wait, its alert and its list line stay as the client's message left them, so
 * the team still sees it as unread and the 15-minute alert email still goes
 * (`moveAfterAccepted` of `send.ts`, which would end all that, is NOT used).
 *
 * `inbox-writes.test.ts` holds this module to what it names: it inserts a
 * message and updates conversations and messages, and deletes nothing.
 */

type Db = ReturnType<typeof getAdminClient>["database"];

/** The most the whole of one payload's welcomes may take (after the answer, so nobody waits). */
const WELCOME_DEADLINE_MS = 25_000;

/** What a welcome came to, for the tests and the log (never what was written). */
export type WelcomeOutcome =
  | "sent"
  | "off"
  | "no_text"
  | "not_welcomable"
  | "not_configured"
  | "opted_out"
  | "recent"
  | "claimed_elsewhere"
  | "failed"
  | "unconfirmed";

/** What a test may stand in for. The webhook passes nothing. */
export type WelcomeDeps = {
  sendText?: (send: TextSend) => Promise<TextSendResult>;
  isConfigured?: () => boolean;
  clock?: () => Date;
};

type Row = Record<string, unknown>;

/** Meta's reason as it is kept: its code and words, on one line, cut short. */
function reasonText(result: { error: string; code?: number }): string {
  const text = cleanLine(result.error, 280) ?? "WhatsApp error";
  return typeof result.code === "number" ? `${result.code}: ${text}` : text;
}

/** Closes a `sending` row, once more if the first try fails (Meta's answer is already in hand). */
async function closeRow(
  db: Db,
  messageId: string,
  patch: Row,
): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { error } = await db
      .from("whatsapp_messages")
      .update(patch)
      .eq("id", messageId)
      .eq("status", "sending");
    if (!error) return true;
    console.error(
      `[inbox welcome] could not close message ${messageId} (attempt ${attempt + 1}):`,
      error.message,
    );
  }
  return false;
}

/**
 * Gives the claim back, but only if it is still the one this call made (a
 * welcome claimed again by somebody else in the meantime is left alone).
 */
async function giveClaimBack(
  db: Db,
  conversationId: string,
  stamp: string,
  before: string | null,
): Promise<void> {
  const { error } = await db
    .from("whatsapp_conversations")
    .update({ welcomed_at: before })
    .eq("id", conversationId)
    .eq("welcomed_at", stamp);
  if (error) {
    console.error(
      `[inbox welcome] could not give back the claim of conversation ${conversationId}:`,
      error.message,
    );
  }
}

/**
 * Welcomes one conversation if every rule above says yes. Never throws:
 * anything unforeseen is `failed` and logged by id.
 */
export async function sendWelcome(
  db: Db,
  candidate: WelcomeCandidate,
  setting: WelcomeSetting,
  deps: WelcomeDeps = {},
): Promise<WelcomeOutcome> {
  try {
    const sendText = deps.sendText ?? sendTextMessage;
    const configured = deps.isConfigured ?? isWhatsAppConfigured;
    const now = (deps.clock ?? (() => new Date()))();

    // 1. Switched on at all (the cheapest "no" first).
    if (!setting.enabled) return "off";

    // 2. A message that earns one, and is not a STOP.
    if (!isWelcomeKind(candidate.kind) || isOptOutText(candidate.body)) {
      return "not_welcomable";
    }
    if (!configured()) return "not_configured";

    // 3. The number: its contact (language and opt-out), the STOP list.
    const phone = toCampaignPhone(candidate.phone);
    if (!phone) return "not_welcomable";
    let preferred: unknown = null;
    if (candidate.contactId) {
      const { data, error } = await db
        .from("contacts")
        .select("preferred_language, whatsapp_opted_out_at")
        .eq("id", candidate.contactId)
        .maybeSingle();
      if (error) {
        console.error(
          `[inbox welcome] could not read the contact of conversation ${candidate.conversationId}:`,
          error.message,
        );
        return "failed";
      }
      const contact = data as {
        preferred_language: unknown;
        whatsapp_opted_out_at: unknown;
      } | null;
      if (contact?.whatsapp_opted_out_at) return "opted_out";
      preferred = contact?.preferred_language ?? null;
    }
    const listed = await loadSuppressedPhones(db, [phone]);
    if (listed.has(phone)) return "opted_out";

    // 1 again, with her language: the text she would be sent.
    const body = welcomeBody(setting, welcomeLocaleOf(preferred));
    if (body === null) return "no_text";

    // 4 and the second lock's current value. A missing column fails here.
    const conversationRead = await db
      .from("whatsapp_conversations")
      .select("id, handler, welcomed_at")
      .eq("id", candidate.conversationId)
      .maybeSingle();
    if (conversationRead.error) {
      console.error(
        `[inbox welcome] could not read conversation ${candidate.conversationId}:`,
        conversationRead.error.message,
      );
      return "failed";
    }
    const conversation = conversationRead.data as {
      id: string;
      handler: string;
      welcomed_at: string | null;
    } | null;
    if (!conversation || conversation.handler !== "team") {
      return "not_welcomable";
    }
    if (!mayClaimWelcome(conversation.welcomed_at, now)) return "recent";

    // 5. The silence: nothing before this message, but long ago.
    const thisMessage = await db
      .from("whatsapp_messages")
      .select("created_at")
      .eq("id", candidate.messageId)
      .maybeSingle();
    const thisAt = (thisMessage.data as { created_at: string } | null)
      ?.created_at;
    if (thisMessage.error || !thisAt) {
      console.error(
        `[inbox welcome] could not read message ${candidate.messageId}`,
      );
      return "failed";
    }
    const prior = await db
      .from("whatsapp_messages")
      .select("created_at")
      .eq("conversation_id", candidate.conversationId)
      .neq("kind", "reaction")
      .lt("created_at", thisAt)
      .order("created_at", { ascending: false })
      .limit(1);
    if (prior.error) {
      console.error(
        `[inbox welcome] could not read the history of conversation ${candidate.conversationId}:`,
        prior.error.message,
      );
      return "failed";
    }
    const priorRows = (prior.data ?? []) as { created_at: string }[];
    if (!isFirstOrAfterSilence(priorRows[0]?.created_at ?? null, now)) {
      return "recent";
    }

    // 6. The claim: compare and set, before anything is written or sent.
    const stamp = now.toISOString();
    const claimQuery = db
      .from("whatsapp_conversations")
      .update({ welcomed_at: stamp })
      .eq("id", candidate.conversationId);
    const claimed = await (
      conversation.welcomed_at === null
        ? claimQuery.is("welcomed_at", null)
        : claimQuery.eq("welcomed_at", conversation.welcomed_at)
    ).select("id");
    if (claimed.error) {
      console.error(
        `[inbox welcome] could not claim conversation ${candidate.conversationId}:`,
        claimed.error.message,
      );
      return "failed";
    }
    if (!Array.isArray(claimed.data) || claimed.data.length === 0) {
      return "claimed_elsewhere";
    }

    // The row, BEFORE it leaves, so a function that dies from here on still
    // leaves the thread showing what was being sent.
    const written = await db
      .from("whatsapp_messages")
      .insert({
        conversation_id: candidate.conversationId,
        direction: "out",
        author: "system",
        kind: "text",
        body,
        status: "sending",
      })
      .select("id")
      .single();
    const row = written.data as { id: string } | null;
    if (written.error || !row) {
      // Nothing was begun: the claim goes back.
      console.error(
        `[inbox welcome] could not write the welcome of conversation ${candidate.conversationId}:`,
        written.error?.message ?? "no row came back",
      );
      await giveClaimBack(
        db,
        candidate.conversationId,
        stamp,
        conversation.welcomed_at,
      );
      return "failed";
    }

    let result: TextSendResult;
    try {
      result = await sendText({ to: phone, body });
    } catch {
      // `sendTextMessage` never throws; a stand-in that does says nothing
      // about whether anything left: unconfirmed, the claim stays.
      await closeRow(db, row.id, {
        status: "failed",
        error: `${UNCONFIRMED_MARK} the send did not answer`,
      });
      return "unconfirmed";
    }

    if (result.status === "sent") {
      const closed = await closeRow(db, row.id, {
        status: "sent",
        provider_id: result.providerId,
        sent_at: stamp,
      });
      if (!closed) {
        console.error(
          `[inbox welcome] message ${row.id} WAS sent but its row could not be closed; it stays at "sending" and reads as unconfirmed`,
        );
      }
      return "sent";
    }

    if (result.status === "failed" && result.ambiguous) {
      await closeRow(db, row.id, {
        status: "failed",
        error: `${UNCONFIRMED_MARK} ${reasonText(result)}`,
      });
      return "unconfirmed";
    }

    // Refused, or not configured: Meta did not take it. The claim goes back.
    const reason =
      result.status === "skipped"
        ? "WhatsApp is not configured"
        : reasonText(result);
    await closeRow(db, row.id, { status: "failed", error: reason });
    await giveClaimBack(
      db,
      candidate.conversationId,
      stamp,
      conversation.welcomed_at,
    );
    return "failed";
  } catch (err) {
    console.error(
      `[inbox welcome] conversation ${candidate.conversationId}:`,
      loggable(err),
    );
    return "failed";
  }
}

/**
 * Every candidate of one payload, one after another, with the setting read
 * once. A setting that is off or cannot be read ends it before anything else
 * is asked. Never throws.
 */
export async function welcomeWithin(
  db: Db,
  candidates: readonly WelcomeCandidate[],
  deps: WelcomeDeps = {},
): Promise<WelcomeOutcome[]> {
  if (candidates.length === 0) return [];
  const read = await readWelcomeSetting(db);
  if (read.kind !== "ok" || !read.setting.enabled) return [];
  const outcomes: WelcomeOutcome[] = [];
  for (const candidate of candidates) {
    outcomes.push(await sendWelcome(db, candidate, read.setting, deps));
  }
  return outcomes;
}

/**
 * Hands the welcomes of a payload's new messages to the platform to run after
 * the answer, inside a deadline of their own. Outside a request (a test) it
 * runs to the end first. Never throws.
 */
export function scheduleWelcomes(
  db: Db,
  candidates: readonly WelcomeCandidate[],
  deps: WelcomeDeps = {},
): Promise<void> {
  if (candidates.length === 0) return Promise.resolve();
  return afterResponse(async () => {
    try {
      await withinDeadline(
        welcomeWithin(db, candidates, deps),
        WELCOME_DEADLINE_MS,
        "inbox welcome",
      );
    } catch (err) {
      console.error("[inbox welcome] could not run:", loggable(err));
    }
  });
}
