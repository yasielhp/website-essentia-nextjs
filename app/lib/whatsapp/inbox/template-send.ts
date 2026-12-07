import { z } from "zod";
import {
  isWhatsAppConfigured,
  sendTemplateMessage,
  type TemplateSend,
} from "@/lib/whatsapp/client";
import {
  asInboxAdmin,
  INBOX_SEND_DEADLINE_MS,
  type InboxFailure,
} from "@/lib/whatsapp/inbox/admin-call";
import { viewOf } from "@/lib/whatsapp/inbox/read";
import { settleSend } from "@/lib/whatsapp/inbox/send";
import {
  cleanParams,
  filledBody,
  PARAM_MAX,
  PARAMS_MAX_COUNT,
  TEMPLATE_LOCALES,
  templateLocaleOf,
  templateRefusal,
} from "@/lib/whatsapp/inbox/template-rules";
import {
  readNumberContext,
  readTemplate,
} from "@/lib/whatsapp/inbox/template-source";
import type { MessageStatus, MessageView } from "@/lib/whatsapp/inbox/types";
import type { WhatsAppSendResult } from "@/lib/whatsapp/types";

/**
 * The team answers a client with a TEMPLATE: the one thing Meta lets through
 * once the 24 hours that follow her last message have passed (or when she has
 * never written).
 *
 * SERVER ONLY, for administrators only, through the same door as the free-text
 * reply (`admin-call.ts`, the deadline of a send), and ordered the same way,
 * because the same two things must hold: a message must never go out twice by
 * itself, and the team must never be told "failed" about one that went out.
 * What is different is who may be written to and what may be written:
 *
 *  1. the input is validated (strict; the values are cleaned and counted
 *     against the template's own `{{n}}`, and a value over the limit is
 *     refused, never cut);
 *  2. nothing is configured: `not_configured`, before anything is written;
 *  3. the conversation is read, and the NUMBER is judged (`template-source.ts`):
 *     a number that said STOP, or that cannot be looked up, is `opted_out`
 *     and Meta is not asked, window open or closed. A STOP list that cannot be
 *     read ends the call as `failed`: nothing is sent on a list nobody read;
 *  4. the template is read by its id and judged by the SAME rules the picker
 *     used (`templateRefusal`: approved, utility, the language, nothing the
 *     dashboard cannot fill). What the screen says about it is not trusted:
 *     one that was paused since the list was drawn is `template_unavailable`;
 *  5. the message is written as `sending` BEFORE it leaves, `kind` `template`,
 *     its text the template's with the values in (what the client reads);
 *  6. Meta is asked (`sendTemplateMessage`, which never throws) and the row is
 *     closed, and the conversation moved, exactly as for a reply
 *     (`settleSend`): a failure that does not prove Meta did not take the
 *     message is `failed` with `[unconfirmed]` and is NEVER resent by itself.
 *
 * The window is NOT judged: a template is allowed inside it too (the screen
 * only offers it outside). Nothing the person typed ever reaches Meta except
 * as the value of a `{{n}}`.
 */

export type TemplateSendError =
  | InboxFailure
  | "invalid"
  | "not_found"
  | "unconfirmed"
  | "not_configured"
  | "opted_out"
  | "template_unavailable";

export type SendTemplateReply =
  | { ok: true; message: MessageView }
  | {
      ok: false;
      error: TemplateSendError;
      /** The message as it was left, when one was written: the screen can show it failed. */
      message?: MessageView;
    };

/** What a test may stand in for. The Server Action passes nothing. */
export type TemplateSendDeps = {
  sendTemplate?: (send: TemplateSend) => Promise<WhatsAppSendResult>;
  isConfigured?: () => boolean;
  clock?: () => Date;
  deadlineMs?: number;
};

const sendTemplateSchema = z.strictObject({
  conversationId: z.uuid(),
  templateId: z.uuid(),
  // A bound on what is even looked at; the real limit is `PARAM_MAX`.
  params: z.array(z.string().max(PARAM_MAX * 4)).max(PARAMS_MAX_COUNT),
  /** The language the picker was showing; absent, the conversation's own. */
  locale: z.enum(TEMPLATE_LOCALES).optional(),
});

export async function sendInboxTemplateCore(
  accessToken: string | null,
  input: unknown,
  deps: TemplateSendDeps = {},
): Promise<SendTemplateReply> {
  const sendTemplate = deps.sendTemplate ?? sendTemplateMessage;
  const configured = deps.isConfigured ?? isWhatsAppConfigured;

  const run = await asInboxAdmin(
    accessToken,
    deps.deadlineMs ?? INBOX_SEND_DEADLINE_MS,
    "send a template",
    async (call): Promise<SendTemplateReply> => {
      const parsed = sendTemplateSchema.safeParse(input);
      if (!parsed.success) return { ok: false, error: "invalid" };
      const { conversationId, templateId } = parsed.data;

      if (!configured()) return { ok: false, error: "not_configured" };

      const conversation = (await call.rows(
        "read the conversation",
        call.db
          .from("whatsapp_conversations")
          .select("id, phone, contact_id, last_inbound_at")
          .eq("id", conversationId)
          .maybeSingle(),
      )) as {
        id: string;
        phone: string;
        contact_id: string | null;
        last_inbound_at: string | null;
      } | null;
      if (!conversation) return { ok: false, error: "not_found" };

      const number = await readNumberContext(call, conversation);
      if (number.blocked) return { ok: false, error: "opted_out" };

      const locale =
        parsed.data.locale ?? templateLocaleOf(number.preferredLanguage);
      const template = await readTemplate(call, templateId);
      if (!template || templateRefusal(template, locale) !== null) {
        return { ok: false, error: "template_unavailable" };
      }

      const cleaned = cleanParams(parsed.data.params, template.param_count);
      if (!cleaned.ok) return { ok: false, error: "invalid" };
      const values = cleaned.values;
      const body = filledBody(template.body, values);
      if (body === "") return { ok: false, error: "template_unavailable" };
      const nowIso = call.now.toISOString();

      // Written BEFORE it leaves.
      call.wrote = true;
      const { data: written, error: writeError } = await call.run(
        "write the message",
        call.db
          .from("whatsapp_messages")
          .insert({
            conversation_id: conversation.id,
            direction: "out",
            author: "team",
            author_user_id: call.admin.userId,
            kind: "template",
            body,
            status: "sending",
          })
          .select("id, created_at")
          .single(),
      );
      const stored = written as { id: string; created_at: string } | null;
      if (writeError || !stored) {
        // The database said no: nothing was begun, so nothing may have landed.
        call.wrote = false;
        console.error(
          "[inbox] send template: could not write the message:",
          writeError?.message ?? "no row came back",
        );
        return { ok: false, error: "failed" };
      }

      const view = (
        status: MessageStatus,
        error: string | null,
        accepted: boolean,
      ): MessageView =>
        viewOf(
          {
            id: stored.id,
            direction: "out",
            author: "team",
            kind: "template",
            body,
            media: null,
            status,
            error,
            sent_at: accepted ? nowIso : null,
            created_at: stored.created_at,
          },
          call.now,
        );

      const result = await call.run(
        "send the template to WhatsApp",
        sendTemplate({
          to: conversation.phone,
          name: template.name,
          // Meta's own code of the version, as the sync stored it.
          language: template.language,
          bodyParams: values,
        }),
      );

      const settled = await settleSend(
        call,
        {
          stored,
          conversation,
          line: { kind: "template", body },
          nowIso,
          view,
        },
        result,
      );
      if (settled.ok) return settled;
      // Meta's "the window is closed" belongs to free text: a template never
      // gets it, and if it somehow did, it is a failure like any other.
      return {
        ok: false,
        error: settled.error === "window_closed" ? "failed" : settled.error,
        message: settled.message,
      };
    },
    deps.clock,
  );

  if (run.done) return run.value;
  // The call ran out of time after a message was written: it may or may not
  // have gone out, which is the unconfirmed case, not a plain timeout.
  if (run.error === "timeout" && run.wrote) {
    return { ok: false, error: "unconfirmed" };
  }
  return { ok: false, error: run.error };
}
