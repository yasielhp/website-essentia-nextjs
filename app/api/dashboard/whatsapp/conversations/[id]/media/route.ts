import { sendInboxMediaCore } from "@/lib/whatsapp/inbox/media-send";
import { OUTGOING_MAX_BYTES } from "@/lib/whatsapp/inbox/outgoing-media";
import { failure, guardAdmin, readQuery, reply } from "../../../_shared";

/**
 * POST /api/dashboard/whatsapp/conversations/<id>/media
 *   a form with `file` (a photo or an audio) and, for a photo, `caption`
 *   ->  the same answer a text reply gets: `{ ok: true, message }` or
 *       `{ ok: false, error, message? }`
 *
 * The team sends a client a photo or an audio, inside the 24 hours that follow
 * her last message. Everything that decides it is `sendInboxMediaCore`: this
 * is the door (an administrator's bearer token, a strict form, a limit on what
 * is even read).
 *
 * A route and not a Server Action: an action's arguments are capped at one
 * megabyte, a file is more, and sending it can take most of a minute, which
 * would hold up every other action of the page. The session is the bearer
 * token alone (never the cookie), so a POST here cannot be caused from another
 * site.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The status each answer stands for; the body always says which it was. */
const STATUS: Record<string, number> = {
  forbidden: 403,
  invalid: 400,
  not_found: 404,
  too_large: 413,
  unsupported: 415,
  window_closed: 409,
  not_configured: 503,
  unconfirmed: 502,
  timeout: 504,
  failed: 500,
};

const refuse = (error: string) =>
  reply({ ok: false, error }, STATUS[error] ?? 500);

/** A form's own overhead (the boundaries, the names) on top of the file. */
const FORM_SLACK_BYTES = 64 * 1024;

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const admin = await guardAdmin(request);
  if ("response" in admin) return admin.response;
  // As every route of the inbox answers a query it does not take.
  if (readQuery(request, []) === null) return failure("invalid");
  const { id } = await params;

  // A body that says it is too big is not read at all.
  const declared = Number(request.headers.get("content-length"));
  if (
    Number.isFinite(declared) &&
    declared > OUTGOING_MAX_BYTES + FORM_SLACK_BYTES
  ) {
    return refuse("too_large");
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return refuse("invalid");
  }
  // A strict form: the file, the words under it, and nothing else.
  for (const key of form.keys()) {
    if (key !== "file" && key !== "caption") return refuse("invalid");
  }
  const files = form.getAll("file");
  const captions = form.getAll("caption");
  const file = files[0];
  if (files.length !== 1 || !(file instanceof Blob) || captions.length > 1) {
    return refuse("invalid");
  }
  const caption = captions[0];
  if (caption !== undefined && typeof caption !== "string") {
    return refuse("invalid");
  }
  if (file.size > OUTGOING_MAX_BYTES) return refuse("too_large");

  const result = await sendInboxMediaCore(admin.token, {
    conversationId: id,
    bytes: new Uint8Array(await file.arrayBuffer()),
    caption: caption ?? null,
    filename: file instanceof File ? file.name : null,
  });
  return reply(result, result.ok ? 200 : (STATUS[result.error] ?? 500));
}
