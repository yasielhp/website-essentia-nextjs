import { findConversationOfContact } from "@/lib/whatsapp/inbox/contact-conversation";
import { failure, guardAdmin, readQuery, reply } from "../../_shared";

/**
 * GET /api/dashboard/whatsapp/by-contact/<contactId>  ->  { conversationId }
 *
 * The conversation of a contact (`null` when she has none), for the link on
 * her contact's page. Administrators only: anybody else is refused with the
 * same answer as every other route of the inbox, so the page of a member of
 * staff simply draws no link.
 */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ contactId: string }> },
) {
  const admin = await guardAdmin(request);
  if ("response" in admin) return admin.response;
  if (readQuery(request, []) === null) return failure("invalid");
  const { contactId } = await params;

  const result = await findConversationOfContact(admin.token, contactId);
  if (!result.ok) return failure(result.error);
  return reply({ conversationId: result.conversationId });
}
