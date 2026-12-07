import type { MediaSendReply } from "@/lib/whatsapp/inbox/media-send";
import type { SendReply } from "@/lib/whatsapp/inbox/send";
import type { SendTemplateReply } from "@/lib/whatsapp/inbox/template-send";
import type { MessageView } from "@/lib/whatsapp/inbox/types";

/**
 * What the screen does with the answer to a reply (in free text, or with a
 * template, which answers in the same shape with two more keys): PURE.
 *
 * The one rule behind all of it: a message must never go out twice because of
 * the screen, and what was typed must never be lost for a message that did not
 * go. So:
 *
 *  - ACCEPTED (`ok`): the draft is cleared and the message is in the thread.
 *  - NOT SENT FOR SURE (`window_closed`, `failed`, `not_configured`, `invalid`,
 *    `forbidden`, `not_found`, `timeout` before anything was written, and a
 *    file that is `unsupported` or `too_large`): the
 *    draft stays, so the text is not lost, and the line under the box says why.
 *  - MAY HAVE GONE OUT (`unconfirmed`): the draft is cleared (a send of it is
 *    on record, as a failed message in the thread) and the thread says "we do
 *    not know whether it arrived"; writing it again is a button of that
 *    message, never automatic, and never before the team has looked.
 *  - AN ANSWER THAT NEVER CAME (the action itself threw: the connection
 *    dropped, the server restarted): nobody knows whether anything was
 *    written, so the thread is read again at once and the draft stays, with a
 *    line that says to look there before sending it again.
 */

export type ReplyNotice =
  | "forbidden"
  | "invalid"
  | "window_closed"
  | "not_found"
  | "failed"
  | "timeout"
  | "unconfirmed"
  | "not_configured"
  /** A template to a number that said STOP: refused, window open or closed. */
  | "opted_out"
  /** A template that stopped being sendable since the list was drawn. */
  | "template_unavailable"
  /** A file that is not a photo or an audio WhatsApp takes. */
  | "unsupported"
  /** A file over the weight a send may have. */
  | "too_large"
  | "unknown";

export type SendOutcome = {
  clearDraft: boolean;
  /** A message to put in the thread now: the row that was written, accepted or failed. */
  message: MessageView | null;
  /** The line to show under the box (translated by the screen); null when all went well. */
  notice: ReplyNotice | null;
  /** The thread is read again right away. */
  refresh: boolean;
};

export function sendOutcome(
  reply: SendReply | SendTemplateReply | MediaSendReply,
): SendOutcome {
  if (reply.ok) {
    return {
      clearDraft: true,
      message: reply.message,
      notice: null,
      refresh: true,
    };
  }
  const message = reply.message ?? null;
  switch (reply.error) {
    case "unconfirmed":
      return {
        clearDraft: message !== null,
        message,
        notice: "unconfirmed",
        refresh: true,
      };
    case "window_closed":
      // The window closed in the meantime: the conversation is read again so
      // the box shows it closed.
      return {
        clearDraft: false,
        message,
        notice: "window_closed",
        refresh: true,
      };
    case "not_found":
      return { clearDraft: false, message, notice: "not_found", refresh: true };
    case "failed":
    case "timeout":
      // A row may have been written even if the answer says failed: read it.
      return { clearDraft: false, message, notice: reply.error, refresh: true };
    case "forbidden":
    case "invalid":
    case "not_configured":
    // A file refused for what it is or what it weighs: nothing was written.
    case "unsupported":
    case "too_large":
      return {
        clearDraft: false,
        message,
        notice: reply.error,
        refresh: false,
      };
    case "opted_out":
    case "template_unavailable":
      // Nothing was written. The list of templates is drawn again: the number
      // may now be blocked, or the template gone.
      return {
        clearDraft: false,
        message,
        notice: reply.error,
        refresh: true,
      };
    default:
      return { clearDraft: false, message, notice: "failed", refresh: true };
  }
}

/** The outcome when the action never answered at all. */
export function unansweredOutcome(): SendOutcome {
  return { clearDraft: false, message: null, notice: "unknown", refresh: true };
}

/**
 * The draft after «write it again» on a message that may not have arrived: its
 * text goes back in the box, after whatever is already there.
 */
export function draftWithRetry(draft: string, text: string | null): string {
  const again = text ?? "";
  if (again === "") return draft;
  if (draft.trim() === "") return again;
  return draft.includes(again) ? draft : `${draft}\n${again}`;
}
