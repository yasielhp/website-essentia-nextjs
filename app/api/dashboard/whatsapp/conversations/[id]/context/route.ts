import { readThreadContext } from "@/lib/whatsapp/inbox/context";
import { failure, guardAdmin, readQuery, reply } from "../../../_shared";

/**
 * GET /api/dashboard/whatsapp/conversations/<id>/context  ->  { lines }
 *
 * What the system already sent to the person of this conversation (the
 * confirmations and reminders of her bookings, the campaigns that wrote to her
 * number), as read-only lines to show in her thread, oldest first. Each line is
 * `{ id, at, source, channel, title, status }`: the line the history kept or
 * the campaign's name, never the internal data of a send (a template's name and parameters, provider ids) and never what she wrote.
 *
 * Its own route, read slowly: it is several queries and a nicety, and a
 * failure of it must not take the thread with it. Administrators only.
 */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const admin = await guardAdmin(request);
  if ("response" in admin) return admin.response;
  if (readQuery(request, []) === null) return failure("invalid");
  const { id } = await params;

  const result = await readThreadContext(admin.token, { conversationId: id });
  if (!result.ok) return failure(result.error);
  return reply({ lines: result.lines });
}
