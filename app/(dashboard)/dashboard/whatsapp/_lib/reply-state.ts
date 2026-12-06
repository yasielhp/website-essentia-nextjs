import { MESSAGE_BODY_MAX } from "@/lib/whatsapp/inbox/types";
import { windowRemainingParts } from "@/lib/whatsapp/inbox/window";

/**
 * What the reply box decides: whether the team may write freely, for how long,
 * whether what is typed can be sent, and what a key press means. PURE.
 *
 * The window is the one the SERVER judged when it read the conversation
 * (`remainingMs`, at `readAt`); the box counts it down from there with the
 * clock of the screen, so it reads "3 h 20 min left" without asking again, and
 * flips to the closed explanation at the minute the window ends. The server
 * judges again when the message is sent: this is only what is shown.
 */

export type ReplyBoxState =
  /** Free text may be sent; `hours` and `minutes` are what is left, rounded up. */
  | { mode: "open"; hours: number; minutes: number }
  /** Past the 24 hours: only an approved template goes. `never`: she has not written yet. */
  | { mode: "closed"; never: boolean };

export function replyBoxState(input: {
  window: { open: boolean; remainingMs: number };
  /** The instant `window` was read, in ms. */
  readAt: number;
  now: number;
  /** She has never written (no message of hers): the explanation differs. */
  neverWrote?: boolean;
}): ReplyBoxState {
  const elapsed = Math.max(0, input.now - input.readAt);
  const remaining = input.window.open
    ? Math.max(0, input.window.remainingMs - elapsed)
    : 0;
  if (remaining <= 0) {
    return { mode: "closed", never: input.neverWrote === true };
  }
  const { hours, minutes } = windowRemainingParts(remaining);
  return { mode: "open", hours, minutes };
}

/** The most code points a message may hold (WhatsApp's own limit). */
export const REPLY_MAX = MESSAGE_BODY_MAX;

/** The length of a text as WhatsApp and the server count it: code points, not UTF-16 units. */
export function replyLength(text: string): number {
  return Array.from(text).length;
}

export type SendCheck =
  | { ok: true; text: string }
  | { ok: false; reason: "empty" | "too_long" | "closed" | "busy" };

/**
 * Whether the draft can be sent now. The text goes as it was typed, apart from
 * the blank lines at either end; the server cleans it and judges it again.
 */
export function sendCheck(input: {
  draft: string;
  state: ReplyBoxState;
  sending: boolean;
}): SendCheck {
  if (input.sending) return { ok: false, reason: "busy" };
  if (input.state.mode !== "open") return { ok: false, reason: "closed" };
  const text = input.draft.replace(/^\s*\n|\s+$/g, "");
  if (text.trim() === "") return { ok: false, reason: "empty" };
  if (replyLength(text) > REPLY_MAX) return { ok: false, reason: "too_long" };
  return { ok: true, text };
}

/**
 * Enter sends, Shift+Enter writes a new line, and Enter that confirms a word
 * of an input method (Japanese, Chinese, an accent waiting to compose) is not
 * a send.
 */
export function enterSends(key: {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}): boolean {
  if (key.key !== "Enter") return false;
  if (key.isComposing) return false;
  if (key.shiftKey || key.altKey) return false;
  return true;
}

/** The counter appears only when the text is getting long. */
export function showsCounter(length: number): boolean {
  return length >= Math.floor(REPLY_MAX * 0.85);
}
