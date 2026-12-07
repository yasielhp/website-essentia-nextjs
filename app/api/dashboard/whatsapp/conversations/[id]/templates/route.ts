import { listInboxTemplates } from "@/lib/whatsapp/inbox/read";
import { failure, guardAdmin, readQuery, reply } from "../../../_shared";

/**
 * GET /api/dashboard/whatsapp/conversations/<id>/templates?locale=es|en
 *   ->  { locale, templates, blocked }
 *
 * The templates the team may answer a conversation with once its 24-hour
 * window has closed: approved by Meta, utility, in the language of the
 * conversation (her contact's, Spanish when there is none) or the one asked
 * for with `locale`, and nothing the dashboard cannot fill. `blocked` says the
 * number said STOP and may not be written to at all. Each `templates` entry is
 * `{ id, name, language, body, paramCount }`.
 *
 * It is a read, so it is a route and not a Server Action: it must not queue
 * behind a send. The send (`sendInboxTemplate`) judges the template and the
 * number again on the server: this is what is offered, never what is trusted.
 * Administrators only.
 */
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const admin = await guardAdmin(request);
  if ("response" in admin) return admin.response;
  const query = readQuery(request, ["locale"]);
  if (query === null) return failure("invalid");
  const { id } = await params;

  const result = await listInboxTemplates(admin.token, {
    conversationId: id,
    ...query,
  });
  if (!result.ok) return failure(result.error);
  return reply({
    locale: result.locale,
    templates: result.templates,
    blocked: result.blocked,
  });
}
