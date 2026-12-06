import { listConversations } from "@/lib/whatsapp/inbox/read";
import { failure, guardAdmin, readQuery, reply } from "../_shared";

/**
 * GET /api/dashboard/whatsapp/conversations?filter=&q=&cursor=
 *   ->  { conversations, nextCursor }
 *
 * One page of the list, newest message first. `filter` is `unanswered`
 * (default), `all` or `closed`; `q` finds a person by name or number; `cursor`
 * is the opaque string the last page gave back. Administrators only. The query
 * takes exactly those three keys; what they hold is judged by the read.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const admin = await guardAdmin(request);
  if ("response" in admin) return admin.response;
  const query = readQuery(request, ["filter", "q", "cursor"]);
  if (query === null) return failure("invalid");

  const result = await listConversations(admin.token, query);
  if (!result.ok) return failure(result.error);
  return reply({
    conversations: result.conversations,
    nextCursor: result.nextCursor,
  });
}
