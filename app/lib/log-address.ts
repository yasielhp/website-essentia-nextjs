/**
 * How a log line may name an e-mail address: never in full. SERVER and
 * browser safe (pure, no imports).
 *
 * Some addresses the centre writes to are strangers' (a visitor typed them
 * into a public form: the welcome window, the footer's newsletter), and a log
 * is read by people and services that must not collect them. So the mailer
 * and the newsletter print `maskAddress(to)`, and pass a provider's own words
 * through `withoutAddress`, which may quote the address.
 */

/**
 * An address as a log line may show it: `a***@example.test` (the first
 * character of the local part, none when it has one or none, and the domain);
 * anything that is not `local@domain` is `***`.
 */
export function maskAddress(address: string): string {
  const at = address.lastIndexOf("@");
  if (at <= 0 || at === address.length - 1) return "***";
  const local = Array.from(address.slice(0, at));
  return `${local.length > 1 ? local[0] : ""}***@${address.slice(at + 1)}`;
}

/**
 * A provider's own words with `address` taken out wherever it is quoted (in
 * any case), so a message such as «… is not a valid address» never carries it
 * into a log.
 */
export function withoutAddress(text: string, address: string): string {
  if (!address) return text;
  const escaped = address.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(escaped, "gi"), maskAddress(address));
}
