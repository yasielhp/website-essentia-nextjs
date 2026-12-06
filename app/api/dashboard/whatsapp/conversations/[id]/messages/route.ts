import { readThread } from "@/lib/whatsapp/inbox/read";
import { failure, guardAdmin, readQuery, reply } from "../../../_shared";

/**
 * GET /api/dashboard/whatsapp/conversations/<id>/messages?after=
 *   ->  { conversation, messages, hasEarlier }
 *
 * One conversation and its messages, oldest first: the latest ones, or, with
 * `after` (the id of the last message the screen has), only what came since.
 * `hasEarlier` is true when the thread is longer than what was read. A
 * message's delivery state can change after it was shown, so the screen reads
 * the whole thread again when it wants fresh ticks. Administrators only.
 */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const admin = await guardAdmin(request);
  if ("response" in admin) return admin.response;
  const query = readQuery(request, ["after"]);
  if (query === null) return failure("invalid");
  const { id } = await params;

  const result = await readThread(admin.token, {
    conversationId: id,
    ...query,
  });
  if (!result.ok) return failure(result.error);
  return reply({
    conversation: result.conversation,
    messages: result.messages,
    hasEarlier: result.hasEarlier,
  });
}
