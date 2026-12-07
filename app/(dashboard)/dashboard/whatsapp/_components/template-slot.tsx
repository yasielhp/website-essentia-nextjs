"use client";

import { useState } from "react";
import type { TemplateLocale } from "@/lib/whatsapp/inbox/template-rules";
import type { ReplyNotice } from "../_lib/send-outcome";
import {
  templateListState,
  templateSendCheck,
  valuesFor,
  type TemplateSendResult,
} from "../_lib/template-state";
import { useTemplateList } from "../_lib/use-template-list";
import { TemplatePicker } from "./template-picker";

/**
 * «Send a template»: where the closed reply box lets the team answer anyway.
 *
 * Past the 24 hours Meta only lets an approved template through, so the reply
 * box (`reply-box.tsx`) says why and, below it, mounts this. It reads the
 * templates that may be offered for the conversation (`useTemplateList`: the
 * language starts as the conversation's own and can be switched), keeps what is
 * chosen and typed for as long as the conversation is open, and hands the send
 * to the screen (`sendInboxTemplate`, which judges the template and the number
 * again on the server and refuses a number that said STOP).
 *
 * What was typed is cleared only when the template was ACCEPTED (or when the
 * list itself turned out to be out of date, which is read again): for any other
 * answer the fields stay, so nothing is lost for a message that did not go.
 */
export function TemplateSlot({
  conversationId,
  sending,
  notice,
  onSend,
}: {
  conversationId: string;
  sending: boolean;
  notice: ReplyNotice | null;
  /** Sends it, and answers what to do with the fields and the list (`TemplateSendResult`). */
  onSend?: (input: {
    templateId: string;
    params: string[];
    locale: TemplateLocale;
  }) => Promise<TemplateSendResult>;
}) {
  // `null`: the conversation's own language, which the server decides.
  const [asked, setAsked] = useState<TemplateLocale | null>(null);
  const { result, retry } = useTemplateList(conversationId, asked);
  const state = templateListState(result);
  const locale: TemplateLocale = result?.ok
    ? result.value.locale
    : (asked ?? "es");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [typed, setTyped] = useState<string[]>([]);
  const template =
    state.status === "ready"
      ? (state.templates.find((choice) => choice.id === selectedId) ?? null)
      : null;
  const values = valuesFor(template, typed);

  return (
    <div data-template-slot data-conversation-id={conversationId}>
      <TemplatePicker
        state={state}
        locale={locale}
        onLocale={(next) => {
          setAsked(next);
          setSelectedId(null);
          setTyped([]);
        }}
        selectedId={selectedId}
        onSelect={(id) => {
          setSelectedId(id);
          setTyped([]);
        }}
        values={values}
        onValue={(index, text) =>
          setTyped(values.map((value, i) => (i === index ? text : value)))
        }
        sending={sending}
        notice={notice}
        onRetry={retry}
        onSend={() => {
          const check = templateSendCheck({ template, values, sending });
          if (!check.ok || !template || !onSend) return;
          void onSend({
            templateId: template.id,
            params: check.params,
            locale,
          }).then((done) => {
            if (done === "kept") return;
            setSelectedId(null);
            setTyped([]);
            if (done === "refresh") retry();
          });
        }}
      />
    </div>
  );
}
