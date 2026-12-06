import { readInboxCounts } from "@/lib/whatsapp/inbox/read";
import { failure, guardAdmin, readQuery, reply } from "../_shared";

/**
 * GET /api/dashboard/whatsapp/summary  ->  { unread, unanswered }
 *
 * The two numbers of the menu: her messages nobody has opened, and the
 * conversations still waiting for an answer. Administrators only. The sidebar
 * reads it on a timer, so it is as small as it can be: counts, no names, no
 * text.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const admin = await guardAdmin(request);
  if ("response" in admin) return admin.response;
  if (readQuery(request, []) === null) return failure("invalid");

  const result = await readInboxCounts(admin.token);
  if (!result.ok) return failure(result.error);
  return reply({
    unread: result.counts.unread,
    unanswered: result.counts.unanswered,
  });
}
