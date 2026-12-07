"use client";

import { useRef, useState, type Ref } from "react";
import { useTranslations } from "next-intl";
import type { TemplateLocale } from "@/lib/whatsapp/inbox/template-rules";
import { IconSpinner, IconX } from "@/components/ui/icons";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { OUTGOING_MAX_BYTES } from "@/lib/whatsapp/inbox/outgoing-media";
import {
  enterSends,
  REPLY_MAX,
  replyLength,
  sendCheck,
  showsCounter,
  type ReplyBoxState,
} from "../_lib/reply-state";
import { formatWeight } from "../_lib/photo-size";
import { preparePhoto, readPickedFile } from "../_lib/send-media";
import type { ReplyNotice } from "../_lib/send-outcome";
import type { TemplateSendResult } from "../_lib/template-state";
import { TemplateSlot } from "./template-slot";

/** WhatsApp's own limit for the words under a photo. */
const CAPTION_MAX = 1024;

/**
 * The box where the team answers.
 *
 * Open while the 24 hours that follow her last message last: it says how long
 * is left (counted from what the server read, redrawn by the screen's clock),
 * Enter sends and Shift+Enter writes a new line (the line that said so under
 * the box was taken off at the owner's request, 2026-12-07). Closed, it says why instead
 * and offers the way that is left: an approved template (`TemplateSlot`).
 *
 * A photo or an audio goes from the same box (the owner's request,
 * 2026-12-07): the clip picks a file, which is judged by its first bytes at
 * once (a kind WhatsApp does not take is refused there, before any upload),
 * and Send sends it; what is typed goes under a photo as its words, and an
 * audio takes none (the text stays in the box).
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
  onSendFile,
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
  /**
   * Sends a photo or an audio; answers whether it was accepted (the file is
   * then let go of). Without it the box offers no clip.
   */
  onSendFile?: (
    file: File,
    kind: "image" | "audio",
    caption: string,
  ) => Promise<boolean>;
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
  const locale = useDashboardLocale();
  const check = sendCheck({ draft, state, sending });
  const length = replyLength(draft);
  const picker = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{
    file: File;
    kind: "image" | "audio";
    /** What the photo weighed before it was made lighter; null when it went as it was. */
    from: number | null;
  } | null>(null);
  /** A photo is being made lighter: Send waits for it. */
  const [preparing, setPreparing] = useState(false);
  /** Why the file that was chosen cannot go: said under the box. */
  const [refused, setRefused] = useState<"unsupported" | "too_large" | null>(
    null,
  );

  const pick = async (file: File | undefined) => {
    setRefused(null);
    if (!file) return;
    const what = await readPickedFile(file);
    // A photo, whatever its kind, is made light at once, so the box shows
    // what will really go; an audio is judged and sent as it is.
    if (what?.kind === "image" || (!what && file.type.startsWith("image/"))) {
      setPicked(null);
      setPreparing(true);
      const photo = await preparePhoto(file);
      setPreparing(false);
      if (!photo) {
        setRefused(what ? "too_large" : "unsupported");
        return;
      }
      const name = file.name.replace(/\.[^.]+$/, "") || "foto";
      setPicked({
        file:
          photo.blob === file
            ? file
            : new File([photo.blob], `${name}.jpg`, { type: "image/jpeg" }),
        kind: "image",
        from: photo.blob === file ? null : photo.from,
      });
      return;
    }
    if (!what) {
      setPicked(null);
      setRefused("unsupported");
      return;
    }
    if (file.size > OUTGOING_MAX_BYTES) {
      setPicked(null);
      setRefused("too_large");
      return;
    }
    setPicked({ file, kind: what.kind, from: null });
  };

  /** The words under a photo: the draft, when it fits a caption. */
  const caption = picked?.kind === "image" ? draft.trim() : "";
  const captionTooLong = Array.from(caption).length > CAPTION_MAX;
  const canSendFile =
    picked !== null &&
    !preparing &&
    !sending &&
    !captionTooLong &&
    onSendFile !== undefined;

  const submit = () => {
    if (picked) {
      if (!canSendFile) return;
      const sent = picked;
      void onSendFile(sent.file, sent.kind, caption).then((accepted) => {
        if (accepted) setPicked((now) => (now === sent ? null : now));
      });
      return;
    }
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
      <p className="text-petroleum-400 text-center text-xs">
        {state.hours > 0
          ? t("windowLeft", { hours: state.hours, minutes: state.minutes })
          : t("windowLeftMinutes", { minutes: state.minutes })}
      </p>
      {preparing && (
        <p role="status" className="text-petroleum-400 text-xs">
          {t("file.preparing")}
        </p>
      )}
      {picked && (
        <div className="bg-sand-100 text-petroleum-700 flex items-center gap-3 self-start rounded-2xl py-1.5 pr-1.5 pl-3 text-sm">
          <span className="min-w-0">
            <span className="block max-w-60 truncate font-medium">
              {picked.file.name || t(`file.${picked.kind}`)}
            </span>
            <span className="text-petroleum-400 block text-xs">
              {t(`file.${picked.kind}`)} ·{" "}
              {formatWeight(picked.file.size, locale)}
              {picked.from !== null &&
                ` ${t("file.optimized", { from: formatWeight(picked.from, locale) })}`}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setPicked(null)}
            disabled={sending}
            aria-label={t("file.remove")}
            className="text-petroleum-400 hover:bg-sand-200 hover:text-petroleum-700 rounded-full p-1.5 disabled:opacity-50"
          >
            <IconX className="size-4" />
          </button>
        </div>
      )}
      {/* One box holds the three: the clip, the text and Send (the owner's
          choice, 2026-12-07). The border is the box's, so the text has none of
          its own and the box lights up while the text has the focus. */}
      <div className="border-sand-300 focus-within:border-petroleum-500 flex items-end gap-1.5 rounded-[1.75rem] border bg-white p-1.5">
        {onSendFile && (
          <>
            <input
              ref={picker}
              type="file"
              accept="image/*,audio/*,.mp3,.m4a,.aac,.amr,.ogg,.opus,.heic"
              className="hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => {
                const file = event.target.files?.[0];
                // The same file can be chosen again after being taken off.
                event.target.value = "";
                void pick(file);
              }}
            />
            <button
              type="button"
              onClick={() => picker.current?.click()}
              disabled={sending || preparing}
              aria-label={t("file.attach")}
              title={t("file.attach")}
              className="text-petroleum-500 hover:bg-sand-100 focus-visible:ring-petroleum-500 inline-flex size-10 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:opacity-50"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className="size-5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21.44 11.05 12.25 20.24a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
            </button>
          </>
        )}
        <textarea
          ref={inputRef}
          value={draft}
          rows={1}
          aria-label={t("label")}
          placeholder={
            picked?.kind === "image"
              ? t("file.captionPlaceholder")
              : t("placeholder")
          }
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
          // It grows with what is typed, up to a few lines, where the
          // browser can size a field by its content; elsewhere it scrolls.
          className="text-petroleum-700 placeholder:text-petroleum-300 [field-sizing:content] max-h-40 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2 py-2.5 text-sm leading-5 outline-none"
        />
        <button
          type="submit"
          disabled={picked ? !canSendFile : !check.ok}
          className="bg-petroleum-700 hover:bg-petroleum-800 inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-5 text-sm font-medium text-white transition-colors disabled:pointer-events-none disabled:opacity-50"
        >
          {sending && <IconSpinner className="size-4 animate-spin" />}
          {sending ? t("sending") : t("send")}
        </button>
      </div>
      {showsCounter(length) && (
        <p
          className={`text-right text-xs ${length > REPLY_MAX ? "text-red-600" : "text-petroleum-300"}`}
        >
          {t("counter", { count: length, max: REPLY_MAX })}
        </p>
      )}
      {!picked && !check.ok && check.reason === "too_long" && (
        <p role="alert" className="text-sm text-red-600">
          {t("tooLong")}
        </p>
      )}
      {picked?.kind === "audio" && draft.trim() !== "" && (
        <p className="text-petroleum-400 text-xs">{t("file.audioNote")}</p>
      )}
      {picked && captionTooLong && (
        <p role="alert" className="text-sm text-red-600">
          {t("file.captionTooLong", { max: CAPTION_MAX })}
        </p>
      )}
      {refused && (
        <p role="alert" className="text-sm text-red-600">
          {t(`errors.${refused}`)}
        </p>
      )}
      {line}
    </form>
  );
}
