import { retryInboxMedia } from "@/lib/whatsapp/inbox/state";
import { failure, guardAdmin, readQuery, reply } from "../../../_shared";

/**
 * POST /api/dashboard/whatsapp/media/<messageId>/retry  ->  { state }
 *
 * Copies the file of one message into the private bucket AGAIN, now, because an
 * administrator asked: for a copy that is still `pending` and for one that
 * `failed` (the cron takes the first kind only, and a `failed` copy is by its
 * definition one that will not work by itself: a host that is not Meta's, a
 * hash that does not match, a file Meta no longer has). `state` is where the
 * copy stands after the attempt: `stored`, `pending` (it did not work this
 * time), `failed`, `too_large`, or `skipped` (it was final already).
 *
 * A route and not a Server Action, like the reads: a copy can take most of a
 * minute (Meta's address, the download, the upload), and Next runs a page's
 * actions one at a time, so an action would hold up an answer sent from the
 * same page. The session is the bearer token alone (never the cookie), which is
 * also why a POST here cannot be caused from another site.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ messageId: string }> },
) {
  const admin = await guardAdmin(request);
  if ("response" in admin) return admin.response;
  if (readQuery(request, []) === null) return failure("invalid");
  const { messageId } = await params;

  const result = await retryInboxMedia(admin.token, { messageId });
  return result.ok ? reply({ state: result.state }) : failure(result.error);
}
