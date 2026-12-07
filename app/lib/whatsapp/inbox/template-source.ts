import type { InboxCall } from "@/lib/whatsapp/inbox/admin-call";
import {
  choiceOf,
  templateRefusal,
  type InboxTemplateRow,
  type TemplateChoice,
  type TemplateLocale,
} from "@/lib/whatsapp/inbox/template-rules";
import { toCampaignPhone } from "@/lib/whatsapp/phone";
import { loadSuppressedPhones } from "@/lib/whatsapp/suppression";

/**
 * What the template reply (the list of templates to choose from, and the send)
 * reads from the database, in ONE place so the two cannot disagree: the
 * templates of the account, and whether this number may be written to at all.
 *
 * SERVER ONLY, read only, and handed the call of the door (`admin-call.ts`):
 * every query here is made after the role check and inside the deadline.
 *
 * THE NUMBER'S STOP. A template is the one message Meta lets through after the
 * window closes, so it is the one that could reach somebody who said STOP. It
 * does not: a number is refused when
 *  - it is on the STOP list (`whatsapp_suppressed_phones`: kept by NUMBER, not
 *    by contact, because the form that stores a phone cannot prove whose it
 *    is), which is the real barrier, since a conversation is linked to a
 *    contact only when exactly one matches the number; or
 *  - the linked contact has `whatsapp_opted_out_at`.
 * A number that cannot be normalised is refused as well: it cannot be looked
 * up, and what cannot be looked up is not sent to. A STOP list that cannot be
 * READ ends the call as `failed` (through `call.run`): nothing is sent on a
 * list nobody could read. A STOP is refused inside an open window too, here:
 * the free-text reply may still go (she wrote, and answering is care), but a
 * template is a notice.
 */

const TEMPLATE_COLUMNS =
  "id, name, language, category, status, body, param_count, unsupported_reason, buttons";

/** The most templates one read looks at: far above any account's, and a ceiling on the answer. */
const TEMPLATE_LIMIT = 200;

export type NumberContext = {
  /** The linked contact's preferred language; null with no contact. */
  preferredLanguage: string | null;
  /** The number may not be written a template: STOP, or no way to look it up. */
  blocked: boolean;
};

export async function readNumberContext(
  call: InboxCall,
  conversation: { phone: string; contact_id: string | null },
): Promise<NumberContext> {
  let preferredLanguage: string | null = null;
  let stoppedOnContact = false;
  if (conversation.contact_id) {
    const contact = (await call.rows(
      "read the contact of the conversation",
      call.db
        .from("contacts")
        .select("preferred_language, whatsapp_opted_out_at")
        .eq("id", conversation.contact_id)
        .maybeSingle(),
    )) as {
      preferred_language: string | null;
      whatsapp_opted_out_at: string | null;
    } | null;
    preferredLanguage = contact?.preferred_language ?? null;
    stoppedOnContact = Boolean(contact?.whatsapp_opted_out_at);
  }

  const phone = toCampaignPhone(conversation.phone);
  if (!phone) return { preferredLanguage, blocked: true };
  const listed = await call.run(
    "read the STOP list",
    loadSuppressedPhones(call.db, [phone]),
  );
  return {
    preferredLanguage,
    blocked: stoppedOnContact || listed.has(phone),
  };
}

/** One template by id, with the columns the rules read; null when there is none. */
export async function readTemplate(
  call: InboxCall,
  id: string,
): Promise<InboxTemplateRow | null> {
  return (await call.rows(
    "read the template",
    call.db
      .from("whatsapp_templates")
      .select(TEMPLATE_COLUMNS)
      .eq("id", id)
      .maybeSingle(),
  )) as InboxTemplateRow | null;
}

/** The templates that may be offered in `locale`, by name. */
export async function readChoosableTemplates(
  call: InboxCall,
  locale: TemplateLocale,
): Promise<TemplateChoice[]> {
  const data = await call.rows(
    "read the templates",
    call.db
      .from("whatsapp_templates")
      .select(TEMPLATE_COLUMNS)
      .eq("status", "APPROVED")
      .eq("category", "UTILITY")
      .is("unsupported_reason", null)
      .order("name", { ascending: true })
      .limit(TEMPLATE_LIMIT),
  );
  return (Array.isArray(data) ? (data as InboxTemplateRow[]) : [])
    .filter((row) => templateRefusal(row, locale) === null)
    .map(choiceOf);
}
