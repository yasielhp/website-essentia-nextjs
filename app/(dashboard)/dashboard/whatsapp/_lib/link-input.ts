/**
 * The «Enlace» of the attach menu: what is typed becomes a web address that
 * goes into the message. PURE.
 *
 * WhatsApp draws a preview (the page's picture and title) for a text that
 * carries an `http(s)` address (`hasLink` of `send.ts` turns it on), so a link
 * to the booking page or to a gift is sent as part of an ordinary text.
 */

const MAX_LENGTH = 2000;

/**
 * The address to put in the message, or null when what was typed is not one:
 * trimmed, `https://` added when it has no scheme, only `http` and `https`,
 * a host with a dot, no spaces, no credentials in it, no more than 2000
 * characters. Nothing is rewritten beyond that: the person's own address goes.
 */
export function linkToInsert(raw: string): string | null {
  const typed = raw.trim();
  if (typed === "" || typed.length > MAX_LENGTH || /\s/.test(typed)) {
    return null;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(typed)
    ? typed
    : `https://${typed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (!url.hostname.includes(".") || url.hostname.endsWith(".")) return null;
  return withScheme;
}

/** The draft with the address after what is there, on its own line when there is text. */
export function draftWithLink(draft: string, url: string): string {
  if (draft.trim() === "") return url;
  const separator = /[\s]$/.test(draft) ? "" : "\n";
  return `${draft}${separator}${url}`;
}
