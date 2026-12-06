import { signMediaUrl } from "@/lib/whatsapp/inbox/read";
import { failure, guardAdmin, readQuery, reply } from "../../_shared";

/**
 * GET /api/dashboard/whatsapp/media/<messageId>
 *   ->  { url, expiresIn, mime, filename, inline }
 *
 * The address of the file of one message: signed, good for 60 seconds, given
 * only to an administrator and only for a file that is really in the private
 * bucket. NEVER a public address: nothing about the file is reachable without
 * asking here first, so it is asked once when the file is drawn, not on every
 * poll.
 *
 * A file that is not in the bucket (yet) is a 409 with `{ error: "not_stored",
 * state }`, `state` being where its copy stands (`pending`, `failed` or
 * `too_large`), so the screen can say which.
 */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ messageId: string }> },
) {
  const admin = await guardAdmin(request);
  if ("response" in admin) return admin.response;
  if (readQuery(request, []) === null) return failure("invalid");
  const { messageId } = await params;

  const result = await signMediaUrl(admin.token, messageId);
  if (!result.ok) {
    return result.error === "not_stored"
      ? failure("not_stored", { state: result.state })
      : failure(result.error);
  }
  return reply({
    url: result.url,
    expiresIn: result.expiresIn,
    mime: result.mime,
    filename: result.filename,
    inline: result.inline,
  });
}
