import type { ApiResult, ConversationOfContact } from "./api";
import { inboxHref } from "./selection";

/**
 * Where the link on a contact's page goes: to her conversation when she has
 * one, nowhere otherwise. PURE.
 *
 * The page asks the inbox's route, which answers an administrator alone; for
 * anybody else (a member of staff reaching the page, a session that ended) and
 * for any failure the answer is "no link": the page shows nothing rather than a
 * link that would lead somewhere that refuses her, or a message about a thing
 * she does not know exists.
 */
export function contactLinkHref(
  result: ApiResult<ConversationOfContact> | null,
): string | null {
  if (!result || !result.ok) return null;
  const id = result.value.conversationId;
  if (id === null) return null;
  const href = inboxHref(id);
  // `inboxHref` answers the bare inbox for an id that is not shaped like one:
  // that is no conversation, so no link.
  return href.includes("?c=") ? href : null;
}
