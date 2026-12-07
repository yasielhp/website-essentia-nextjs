"use server";

import {
  getPromptVersionCore,
  publishPromptCore,
  readPromptsCore,
  restorePromptCore,
  savePromptDraftCore,
  type PromptReadReply,
  type PromptVersionReply,
  type PromptWriteReply,
} from "@/lib/whatsapp/agent/prompts";
import {
  getFeedbackCore,
  listFeedbackCore,
  rateAgentMessageCore,
  setFeedbackStatusCore,
  type FeedbackDetailReply,
  type FeedbackListReply,
  type RateReply,
  type StatusReply,
} from "@/lib/whatsapp/agent/feedback";
import {
  agentApiKeyStatusCore,
  saveAgentApiKeyCore,
} from "@/lib/whatsapp/agent/api-key";
import type {
  AgentKeySaveReply,
  AgentKeyStatusReply,
} from "@/lib/whatsapp/agent/api-key-shape";
import {
  getSessionCore,
  listSessionsCore,
  newConversationCore,
  startSessionCore,
  type SessionListReply,
  type SessionReply,
} from "@/lib/whatsapp/agent/playground";

/**
 * The administrator's side of the WhatsApp agent's playground (phase 2a):
 * the editable prompt (read, save a draft, publish, restore an old version),
 * and, further down, the test conversations and the ratings.
 *
 * Administrators only, and the rules are in `app/lib/whatsapp/agent/` (who may
 * ask, what may be written, an answer within a few seconds whatever the
 * database does). These are public endpoints like every Server Action: the
 * access token is checked on the server, never taken on the browser's word,
 * and an anonymous caller, a staff member, a partner and a client all get the
 * same `forbidden`.
 *
 * A module of actions exports ONLY async functions (a type or a constant
 * exported from here crashes at run time, and the build does not notice): the
 * shapes of the answers are in the modules the cores live in.
 *
 * THE MODEL IS NOT CALLED FROM HERE. A turn of the agent can take most of a
 * minute and Next runs the Server Actions of a page one at a time, so a turn
 * would hold up every save and rating queued behind it: it is the route
 * `POST /api/dashboard/whatsapp-agent/turn`. The one request to the provider
 * made from here is `saveAgentApiKey`'s question "do you accept this key?"
 * (a free request with a five-second limit, asked once per save).
 *
 * THERE IS NO DELETE, on purpose: the history is the table, and a version that
 * is not wanted any more is simply not published. `agent-writes.test.ts` fails
 * if anything deletes from the agent's tables, or if an action here is named
 * like a deletion.
 *
 * Never throw and never return the database's text: every failure is a key the
 * screen translates.
 */

/** The editor's view: the draft, the live prompt, the history. */
export async function getAgentPrompt(
  accessToken: string | null,
): Promise<PromptReadReply> {
  return readPromptsCore(accessToken);
}

/** One version with its text, for the history's diff. */
export async function getAgentPromptVersion(
  accessToken: string | null,
  version: number,
): Promise<PromptVersionReply> {
  return getPromptVersionCore(accessToken, version);
}

/**
 * Saves the text as the draft. The input is `{ body, note?, expected }`:
 * `expected` is what the view being edited said (`PromptView.expected`), and
 * the write lands only if the prompt is still as that view read it, else the
 * answer is `stale`.
 */
export async function saveAgentPromptDraft(
  accessToken: string | null,
  input: unknown,
): Promise<PromptWriteReply> {
  return savePromptDraftCore(accessToken, input);
}

/** Puts the saved draft live (`{ expected }`). */
export async function publishAgentPrompt(
  accessToken: string | null,
  input: unknown,
): Promise<PromptWriteReply> {
  return publishPromptCore(accessToken, input);
}

/** Brings an old version back as a new draft (`{ version, expected }`). */
export async function restoreAgentPrompt(
  accessToken: string | null,
  input: unknown,
): Promise<PromptWriteReply> {
  return restorePromptCore(accessToken, input);
}

/**
 * Starts a test conversation: `{ persona, source }`, where `persona` is
 * `{ kind: "fictional", locale? }` or `{ kind: "contact", contactId }` (an
 * existing contact: the agent then reads HER real bookings) and `source` is
 * `"draft"` or `"published"`.
 */
export async function startAgentPlaygroundSession(
  accessToken: string | null,
  input: unknown,
): Promise<SessionReply> {
  return startSessionCore(accessToken, input);
}

/**
 * «Nueva conversación»: `{ fromSessionId }`. A fresh conversation with the
 * same pretend client and prompt choice, on the text as it is now.
 */
export async function newAgentPlaygroundConversation(
  accessToken: string | null,
  input: unknown,
): Promise<SessionReply> {
  return newConversationCore(accessToken, input);
}

/** The administrator's recent test conversations, and today's spending. */
export async function listAgentPlaygroundSessions(
  accessToken: string | null,
): Promise<SessionListReply> {
  return listSessionsCore(accessToken);
}

/** One of the administrator's test conversations, with its transcript. */
export async function getAgentPlaygroundSession(
  accessToken: string | null,
  sessionId: string,
): Promise<SessionReply> {
  return getSessionCore(accessToken, sessionId);
}

/**
 * Rates one answer of one of the administrator's own test conversations:
 * `{ sessionId, messageIndex, rating, expectedText?, reason?, note? }`.
 *
 * «Bien» (`good`) needs nothing else (an optional note). «Mal» (`bad`)
 * REQUIRES `expectedText`, what the agent should have said: trimmed, 1 to
 * 2000 characters of plain text, enforced here on the server whatever the
 * modal did. The snapshot of the conversation is taken on the server, never
 * from the browser. Rating the same answer again replaces the first rating.
 */
export async function rateAgentMessage(
  accessToken: string | null,
  input: unknown,
): Promise<RateReply> {
  return rateAgentMessageCore(accessToken, input);
}

/**
 * The ratings, newest first, a page at a time: `{ status?, rating?, limit?,
 * before? }`. By default only the «Mal» ones, the corrections.
 */
export async function listAgentFeedback(
  accessToken: string | null,
  input: unknown,
): Promise<FeedbackListReply> {
  return listFeedbackCore(accessToken, input);
}

/** One rating with the conversation it was given on. */
export async function getAgentFeedback(
  accessToken: string | null,
  feedbackId: string,
): Promise<FeedbackDetailReply> {
  return getFeedbackCore(accessToken, feedbackId);
}

/** Marks a correction as resolved: the prompt was edited for it. */
export async function resolveAgentFeedback(
  accessToken: string | null,
  feedbackId: string,
): Promise<StatusReply> {
  return setFeedbackStatusCore(accessToken, {
    id: feedbackId,
    status: "resolved",
  });
}

/** Marks a correction as dismissed: it is not wanted. */
export async function dismissAgentFeedback(
  accessToken: string | null,
  feedbackId: string,
): Promise<StatusReply> {
  return setFeedbackStatusCore(accessToken, {
    id: feedbackId,
    status: "dismissed",
  });
}

/** Opens a resolved or dismissed correction again. */
export async function reopenAgentFeedback(
  accessToken: string | null,
  feedbackId: string,
): Promise<StatusReply> {
  return setFeedbackStatusCore(accessToken, {
    id: feedbackId,
    status: "open",
  });
}

/**
 * What the screen says about the model's key: which one the agent would call
 * with (the stored one, the server's variable, none), the stored key's last
 * four characters and when it was saved. NEVER the key.
 */
export async function getAgentApiKeyStatus(
  accessToken: string | null,
): Promise<AgentKeyStatusReply> {
  return agentApiKeyStatusCore(accessToken);
}

/**
 * Stores the model's key (`{ key }`), replacing the one there was. The
 * provider is asked first whether it accepts it: a key it refuses is not
 * saved. The answer carries the new status, never the key.
 */
export async function saveAgentApiKey(
  accessToken: string | null,
  input: unknown,
): Promise<AgentKeySaveReply> {
  return saveAgentApiKeyCore(accessToken, input);
}
