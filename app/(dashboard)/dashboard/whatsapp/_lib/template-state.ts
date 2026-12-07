import {
  filledBody,
  PARAM_MAX,
  type TemplateChoice,
} from "@/lib/whatsapp/inbox/template-rules";
import { cleanLine } from "@/lib/whatsapp/inbox/plain-text";
import type { SendTemplateReply } from "@/lib/whatsapp/inbox/template-send";
import type { ApiResult, TemplateListRead } from "./api";

/**
 * What the template picker decides before it draws: what its list is (still
 * coming, empty, closed to this number), how many fields to ask for, what the
 * message will read like, and whether it can be sent. PURE: the components
 * only draw what these answer, and the server judges all of it again.
 *
 * Nothing here cuts what was typed: a value that is too long makes the send
 * wait (and says so), because what goes out must be what was read here.
 */

export type TemplateListState =
  | { status: "loading" }
  /** The list could not be read: the picker offers to try again. */
  | { status: "failed" }
  /** The session is over, or this account may not read the inbox. */
  | { status: "denied" }
  /** The number said STOP: no template may be written to it. */
  | { status: "blocked" }
  /** Nothing approved, of utility, in this language. */
  | { status: "empty" }
  | { status: "ready"; templates: TemplateChoice[] };

/** The picker's state for what the read answered (`null`: not answered yet). */
export function templateListState(
  result: ApiResult<TemplateListRead> | null,
): TemplateListState {
  if (result === null) return { status: "loading" };
  if (!result.ok) {
    return result.error === "forbidden" || result.error === "unauthenticated"
      ? { status: "denied" }
      : { status: "failed" };
  }
  if (result.value.blocked) return { status: "blocked" };
  if (result.value.templates.length === 0) return { status: "empty" };
  return { status: "ready", templates: result.value.templates };
}

/**
 * The values for a template's fields: as many as it has, keeping what was
 * already typed in the first ones. No template, no fields.
 */
export function valuesFor(
  template: Pick<TemplateChoice, "paramCount"> | null,
  previous: readonly string[],
): string[] {
  const count = template ? template.paramCount : 0;
  return Array.from({ length: count }, (_, i) => previous[i] ?? "");
}

/** What a field holds, as it will be sent: one line, never cut. */
export function fieldValue(raw: string): string {
  return cleanLine(raw, PARAM_MAX * 4) ?? "";
}

/** How many characters a field holds, counted the way the server counts them. */
export function fieldLength(raw: string): number {
  return Array.from(fieldValue(raw)).length;
}

/** The message as she will read it; a field not filled in yet keeps its `{{n}}`. */
export function previewOf(
  template: Pick<TemplateChoice, "body">,
  values: readonly string[],
): string {
  return filledBody(
    template.body,
    values.map((value) => fieldValue(value)),
  );
}

export type TemplateSendCheck =
  | { ok: true; params: string[] }
  | { ok: false; reason: "none" | "busy" | "incomplete" | "too_long" };

/**
 * Whether the template can be sent now, and with which values. `incomplete`:
 * a field is empty (Meta refuses an empty value); `too_long`: one is over the
 * limit, which is refused and never cut.
 */
export function templateSendCheck(input: {
  template: TemplateChoice | null;
  values: readonly string[];
  sending: boolean;
}): TemplateSendCheck {
  if (input.sending) return { ok: false, reason: "busy" };
  if (!input.template) return { ok: false, reason: "none" };
  const params = valuesFor(input.template, input.values).map(fieldValue);
  if (params.some((value) => Array.from(value).length > PARAM_MAX)) {
    return { ok: false, reason: "too_long" };
  }
  if (params.some((value) => value === "")) {
    return { ok: false, reason: "incomplete" };
  }
  return { ok: true, params };
}

/**
 * What the picker does with what it typed once the send was answered:
 *  - `accepted`: the template went; the fields are cleared;
 *  - `refresh`: nothing was written because the list itself is out of date (the
 *    number said STOP since it was drawn, or the template stopped being
 *    sendable): the list is read again and the choice forgotten;
 *  - `kept`: anything else; the fields stay, so nothing typed is lost for a
 *    message that did not go.
 * An answer that never came (the action threw) is `kept`.
 */
export type TemplateSendResult = "accepted" | "refresh" | "kept";

export function templateSendResult(
  reply: SendTemplateReply | null,
): TemplateSendResult {
  if (reply === null) return "kept";
  if (reply.ok) return "accepted";
  return reply.error === "opted_out" || reply.error === "template_unavailable"
    ? "refresh"
    : "kept";
}
