"use server";

import { sendInboxReplyCore, type SendReply } from "@/lib/whatsapp/inbox/send";
import {
  sendInboxTemplateCore,
  type SendTemplateReply,
} from "@/lib/whatsapp/inbox/template-send";
import {
  markInboxRead as markRead,
  setInboxConversationStatus as setStatus,
  type MarkReadReply,
  type SetStatusReply,
} from "@/lib/whatsapp/inbox/state";

/**
 * What an administrator DOES in the WhatsApp inbox: answer a client (in free
 * text, or with a template once the window has closed), mark her conversation
 * read, close it or open it again. Reading is not here: the list,
 * the thread and the files are routes (`app/api/dashboard/whatsapp/`), because
 * Next runs the actions of a page one at a time and a poll must not queue
 * behind a send.
 *
 * Every action is a THIN door. The rules (who may ask, the strict input, the
 * 24-hour window, the order in which a reply is written and sent, the answer
 * within a deadline whatever the database does) live in
 * `app/lib/whatsapp/inbox/`, behind the one door every call of the inbox goes
 * through. These are public endpoints like every Server Action: the access
 * token is checked on the server, never taken on the browser's word, and an
 * anonymous caller, a member of staff, a partner and a client all get the same
 * `forbidden`.
 *
 * The answer is `{ ok: true, ... }` or `{ ok: false, error }`, `error` being a
 * key the screen translates: `forbidden | invalid | window_closed | not_found |
 * failed | timeout | unconfirmed | not_configured`, and for a template also
 * `opted_out | template_unavailable`. Nothing here throws, and
 * the database's own text never leaves the server.
 *
 * A module of actions exports ONLY async functions (a type or a constant
 * exported from here crashes at run time, and the build does not notice): the
 * shapes of the answers are in `@/lib/whatsapp/inbox/send`, `template-send` and
 * `state`.
 */

/**
 * Answers a client in free text. Input: `{ conversationId, body }`, strict,
 * 1 to 4096 characters. A window that has closed is `window_closed` and Meta
 * is not asked. A send that may or may not have gone out is `unconfirmed`: it
 * is never sent again by itself.
 */
export async function sendInboxReply(
  accessToken: string | null,
  input: unknown,
): Promise<SendReply> {
  return sendInboxReplyCore(accessToken, input);
}

/**
 * Answers a client with an approved TEMPLATE, the one thing WhatsApp lets
 * through once the 24 hours since her last message have passed. Input:
 * `{ conversationId, templateId, params, locale? }`, strict: `params` is one
 * value for each `{{n}}` of the template, each one line and never empty. The
 * server judges the template (approved, utility, the language) and the number
 * AGAIN: a number that said STOP is refused (`opted_out`), window open or
 * closed, and so is a template that stopped being sendable since the list was
 * drawn (`template_unavailable`). A send that may or may not have gone out is
 * `unconfirmed`: it is never sent again by itself.
 */
export async function sendInboxTemplate(
  accessToken: string | null,
  input: unknown,
): Promise<SendTemplateReply> {
  return sendInboxTemplateCore(accessToken, input);
}

/**
 * Marks a conversation read. Input: `{ conversationId, seenAt? }`, where
 * `seenAt` is the time of the last message of hers the screen drew: with it, a
 * message that arrived in the meantime stays unread.
 */
export async function markInboxRead(
  accessToken: string | null,
  input: unknown,
): Promise<MarkReadReply> {
  return markRead(accessToken, input);
}

/**
 * Closes a conversation or opens it again. Input: `{ conversationId, status }`,
 * `status` being `open` or `closed`. Closing says it is dealt with: the wait
 * for an answer ends and nobody is emailed about it.
 */
export async function setInboxConversationStatus(
  accessToken: string | null,
  input: unknown,
): Promise<SetStatusReply> {
  return setStatus(accessToken, input);
}
