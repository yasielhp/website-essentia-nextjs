/**
 * The ONE-CLICK unsubscribe of the newsletter's emails (RFC 8058): what the
 * `List-Unsubscribe` header of a campaign or of the welcome code points at.
 *
 * Gmail and Yahoo show an «Unsubscribe» button next to the sender and, when
 * the email also carries `List-Unsubscribe-Post: List-Unsubscribe=One-Click`,
 * they POST to the header's address WITHOUT the person opening anything, and
 * tell her she is off the list. Until 2026-12-09 the header pointed at the
 * unsubscribe PAGE, which has no POST handler: the provider got a 200 for the
 * page, told her she was unsubscribed, and nothing changed. The header now
 * points at `POST /api/newsletter/one-click?token=…`, which takes her off.
 *
 * The link in the body of the email still goes to the page (a person reads
 * it, and confirms there). Pure: the senders and the route share it.
 */

export const ONE_CLICK_PATH = "/api/newsletter/one-click";

/** `contacts.unsubscribe_token` is a `gen_random_uuid()`. */
const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUnsubscribeToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN.test(value);
}

/**
 * The address of the `List-Unsubscribe` header for this token. `lang=es`
 * only says which page a GET (a person who opens the address by hand) is sent
 * to; a POST ignores it.
 */
export function oneClickUnsubscribeUrl(
  appUrl: string,
  token: string,
  locale: "en" | "es",
): string {
  const base = appUrl.replace(/\/+$/, "");
  return `${base}${ONE_CLICK_PATH}?token=${encodeURIComponent(token)}${locale === "es" ? "&lang=es" : ""}`;
}

/** The unsubscribe page in that language, where a GET is sent. */
export function unsubscribePagePath(
  token: string,
  locale: "en" | "es",
): string {
  return `${locale === "es" ? "/es" : ""}/newsletter/unsubscribe?token=${encodeURIComponent(token)}`;
}

/**
 * The unsubscribe headers of a newsletter email. With a usable token, the
 * one-click address and the `List-Unsubscribe-Post` that lets a provider POST
 * to it; without one, only the page (`pageUrl`), and NO claim of one-click.
 */
export function unsubscribeHeaders(
  appUrl: string,
  token: string | null | undefined,
  locale: "en" | "es",
  pageUrl: string,
): Record<string, string> {
  return isUnsubscribeToken(token)
    ? {
        "List-Unsubscribe": `<${oneClickUnsubscribeUrl(appUrl, token, locale)}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      }
    : { "List-Unsubscribe": `<${pageUrl}>` };
}
