import type { getAdminClient } from "@/lib/insforge-admin";

/**
 * The language a client email about a web booking goes out in, when nobody
 * passes one: the contact's `preferred_language`, found by the booking's
 * contact id or, without one, by its address. English only when the contact
 * says so; Spanish otherwise, a contact that cannot be read included.
 *
 * The paid confirmation (`handleBookingPaid`) and the payment-not-completed
 * email (`notifyPaymentIncomplete`) both ask this, so one booking's two
 * emails cannot disagree. SERVER ONLY (it is handed the service key's client).
 */
export async function contactLocale(
  client: ReturnType<typeof getAdminClient>,
  contactId: string | null,
  email: string,
): Promise<"en" | "es"> {
  const query = client.database.from("contacts").select("preferred_language");
  const { data } = contactId
    ? await query.eq("id", contactId).maybeSingle()
    : await query.eq("email", email.trim().toLowerCase()).maybeSingle();
  return (data as { preferred_language: string | null } | null)
    ?.preferred_language === "en"
    ? "en"
    : "es";
}
