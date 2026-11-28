import {
  parsePromoReply,
  promoOff,
  type PromoReply,
} from "@/lib/promo/response";

/**
 * Asking the route, and what is done with the answer.
 *
 * ONCE PER LANGUAGE PER PAGE VIEW: the answer (a promise, so two asks that
 * overlap share one request) is kept for as long as the page is open, so a
 * visitor who goes to the booking page and back does not ask again. A failed ask
 * is not kept, so the next one tries again; what failed is "no window" for the
 * one that asked.
 *
 * The request carries no cookies (`credentials: "omit"`): the answer is the
 * same for everybody, a CDN may keep it, and nothing about her goes with it.
 */

export type FetchLike = (
  input: string,
  init?: { headers?: Record<string, string>; credentials?: "omit" },
) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export function createReplySource(
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
) {
  const replies = new Map<string, Promise<PromoReply>>();

  async function ask(lang: string): Promise<PromoReply | null> {
    try {
      const response = await fetchImpl(`/api/promo-modal?locale=${lang}`, {
        headers: { Accept: "application/json" },
        credentials: "omit",
      });
      if (!response.ok) return null;
      return parsePromoReply(await response.json());
    } catch {
      return null;
    }
  }

  return {
    load(lang: string): Promise<PromoReply> {
      const kept = replies.get(lang);
      if (kept) return kept;
      const asked = ask(lang).then((reply) => {
        if (reply === null) replies.delete(lang);
        return reply ?? promoOff();
      });
      replies.set(lang, asked);
      return asked;
    },
  };
}

/** The page view's own. */
export const replySource = createReplySource();

/**
 * What to do with a promise's value, unless it was cancelled first: a component
 * that was unmounted before the answer came must not be handed it. Returns the
 * cancel.
 */
export function whenSettled<T>(
  promise: Promise<T>,
  onValue: (value: T) => void,
): () => void {
  let alive = true;
  void promise.then((value) => {
    if (alive) onValue(value);
  });
  return () => {
    alive = false;
  };
}
