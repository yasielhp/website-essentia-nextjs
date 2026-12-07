"use client";

import type { Ref } from "react";
import { useTranslations } from "next-intl";
import type { TemplateLocale } from "@/lib/whatsapp/inbox/template-rules";
import { IconSpinner } from "@/components/ui/icons";
import {
  enterSends,
  REPLY_MAX,
  replyLength,
  sendCheck,
  showsCounter,
  type ReplyBoxState,
} from "../_lib/reply-state";
import type { ReplyNotice } from "../_lib/send-outcome";
import type { TemplateSendResult } from "../_lib/template-state";
import { TemplateSlot } from "./template-slot";

/**
 * The box where the team answers.
 *
 * Open while the 24 hours that follow her last message last: it says how long
 * is left (counted from what the server read, redrawn by the screen's clock),
 * Enter sends and Shift+Enter writes a new line. Closed, it says why instead
 * and offers the way that is left: an approved template (`TemplateSlot`).
 *
 * What was typed is never lost for a message that did not go: the draft is the
 * screen's, kept until the send is accepted. The send button is off while a
 * send is going, so a double click cannot send twice.
 */
export function ReplyBox({
  conversationId,
  state,
  draft,
  onDraft,
  sending,
  notice,
  onSend,
  inputRef,
  template,
}: {
  conversationId: string;
  state: ReplyBoxState;
  draft: string;
  onDraft: (text: string) => void;
  sending: boolean;
  notice: ReplyNotice | null;
  onSend: (text: string) => void;
  inputRef?: Ref<HTMLTextAreaElement>;
  /** The send of a template, and where it stands: what the closed box offers. */
  template?: {
    sending: boolean;
    notice: ReplyNotice | null;
    onSend: (input: {
      templateId: string;
      params: string[];
      locale: TemplateLocale;
    }) => Promise<TemplateSendResult>;
  };
}) {
  const t = useTranslations("dashboard.whatsappInbox.reply");
  const check = sendCheck({ draft, state, sending });
  const length = replyLength(draft);

  const submit = () => {
    if (check.ok) onSend(check.text);
  };

  const line = notice ? (
    <p role="alert" className="text-sm text-red-600">
      {t(`errors.${notice}`)}
    </p>
  ) : null;

  if (state.mode === "closed") {
    return (
      <div className="border-sand-200 flex flex-col gap-3 border-t bg-white px-4 py-3">
        <p className="text-petroleum-500 text-sm">
          {state.never ? t("never") : t("closed")}
        </p>
        <TemplateSlot
          conversationId={conversationId}
          sending={template?.sending ?? false}
          notice={template?.notice ?? null}
          onSend={template?.onSend}
        />
        {line}
      </div>
    );
  }

  return (
    <form
      className="border-sand-200 flex flex-col gap-2 border-t bg-white px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <p className="text-petroleum-400 text-xs">
        {state.hours > 0
          ? t("windowLeft", { hours: state.hours, minutes: state.minutes })
          : t("windowLeftMinutes", { minutes: state.minutes })}
      </p>
      <div className="flex items-end gap-2">
        <textarea
          ref={inputRef}
          value={draft}
          rows={2}
          aria-label={t("label")}
          placeholder={t("placeholder")}
          readOnly={sending}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              enterSends({
                key: event.key,
                shiftKey: event.shiftKey,
                altKey: event.altKey,
                isComposing: event.nativeEvent.isComposing,
              })
            ) {
              event.preventDefault();
              submit();
            }
          }}
          className="border-sand-300 text-petroleum-700 focus:border-petroleum-500 max-h-40 min-h-[3.25rem] flex-1 resize-y rounded-2xl border bg-white px-3.5 py-2.5 text-sm outline-none"
        />
        <button
          type="submit"
          disabled={!check.ok}
          className="bg-petroleum-700 hover:bg-petroleum-800 inline-flex h-11 shrink-0 items-center gap-2 rounded-full px-5 text-sm font-medium text-white transition-colors disabled:pointer-events-none disabled:opacity-50"
        >
          {sending && <IconSpinner className="size-4 animate-spin" />}
          {sending ? t("sending") : t("send")}
        </button>
      </div>
      <div className="text-petroleum-300 flex items-center justify-between gap-3 text-xs">
        <span>{t("hint")}</span>
        {showsCounter(length) && (
          <span className={length > REPLY_MAX ? "text-red-600" : undefined}>
            {t("counter", { count: length, max: REPLY_MAX })}
          </span>
        )}
      </div>
      {!check.ok && check.reason === "too_long" && (
        <p role="alert" className="text-sm text-red-600">
          {t("tooLong")}
        </p>
      )}
      {line}
    </form>
  );
}
