/**
 * Which conversation is open: the address says it (`?c=<id>`), so a link from
 * an email, the back button of a phone and a reload all land where they
 * should. PURE.
 *
 * What comes from the address is never trusted further than "this is shaped
 * like an id": the read it leads to asks the server, which judges it again.
 */

export const INBOX_PATH = "/dashboard/whatsapp";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The id in `?c=`, lower case, or null when there is none or it is not shaped like one. */
export function parseSelected(value: string | null | undefined): string | null {
  return typeof value === "string" && UUID.test(value)
    ? value.toLowerCase()
    : null;
}

/** The address of the inbox, with a conversation open when there is one. */
export function inboxHref(conversationId?: string | null): string {
  const id = parseSelected(conversationId);
  return id ? `${INBOX_PATH}?c=${id}` : INBOX_PATH;
}
