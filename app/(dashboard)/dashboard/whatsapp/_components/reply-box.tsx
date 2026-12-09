"use client";

import { useEffect, useId, useRef, useState, type Ref } from "react";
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
import { draftWithLink, linkToInsert } from "../_lib/link-input";
import type { PayableBooking } from "../_lib/payable-bookings";
import type { PayLinkNotice, PayLinkOutcome } from "../_lib/pay-link";
import { formatWeight } from "../_lib/photo-size";
import { preparePhoto, readPickedFile } from "../_lib/send-media";
import type { ReplyNotice } from "../_lib/send-outcome";
import type { TemplateSendResult } from "../_lib/template-state";
import { AttachButton, AttachTray, type AttachChoice } from "./attach-menu";
import { PayLinkPicker } from "./pay-link-picker";
import { TemplateDialog } from "./template-dialog";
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
 * The clip opens a ROW of choices between the line of how long is left (at the
 * top, on the left) and the box (the owner's requests, 2026-12-07): a photo, a
 * file (a PDF), an audio, a link and a template. A file is judged by its first bytes
 * at once (a kind WhatsApp does not take is refused there, before any
 * upload) and Send sends it; what is typed goes under a photo or a PDF as its
 * words, and an audio takes none (the text stays in the box). A link is typed
 * into a small field and added to the text, which WhatsApp then draws with its
 * preview. A PAYMENT LINK (point 2.5 of the corrections) is offered only when
 * the contact has a booking waiting for payment: a small list of those
 * bookings opens above the box, and the one chosen makes the link and puts the
 * text that carries it into the draft, which a person reads before sending.
 * A template opens a window to choose and fill it: it can be sent while the 24
 * hours are open too.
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
  payLink,
}: {
  conversationId: string;
  state: ReplyBoxState;
  draft: string;
  onDraft: (text: string) => void;
  sending: boolean;
  notice: ReplyNotice | null;
  onSend: (text: string) => void;
  /**
   * Sends a photo, a PDF or an audio; answers whether it was accepted (the
   * file is then let go of). Without it the list offers no file.
   */
  onSendFile?: (
    file: File,
    kind: "image" | "document" | "audio",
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
  /**
   * The payment link: the bookings it can be made for (the choice is offered
   * only when there is one) and the call that makes it. `onCreate` never
   * throws: it answers whether the text went into the draft or why not.
   */
  payLink?: {
    bookings: readonly PayableBooking[];
    onCreate: (bookingId: string) => Promise<PayLinkOutcome>;
  };
}) {
  const t = useTranslations("dashboard.whatsappInbox.reply");
  const tCommon = useTranslations("dashboard.common");
  const locale = useDashboardLocale();
  const check = sendCheck({ draft, state, sending });
  const length = replyLength(draft);
  const textareaId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{
    file: File;
    kind: "image" | "document" | "audio";
    /** What the photo weighed before it was made lighter; null when it went as it was. */
    from: number | null;
  } | null>(null);
  /** A photo is being made lighter: Send waits for it. */
  const [preparing, setPreparing] = useState(false);
  /** Why the file that was chosen cannot go: said under the box. */
  const [refused, setRefused] = useState<"unsupported" | "too_large" | null>(
    null,
  );

  /** The link field above the box, when it is open, and what is typed in it. */
  const [link, setLink] = useState<{ text: string; invalid: boolean } | null>(
    null,
  );
  const [templateOpen, setTemplateOpen] = useState(false);

  /** The list of bookings for a payment link, when it is open. */
  const [payOpen, setPayOpen] = useState(false);
  /** The booking whose link is being made, and why the last one was not. */
  const [payBusy, setPayBusy] = useState<string | null>(null);
  const [payNotice, setPayNotice] = useState<PayLinkNotice | null>(null);
  // One link at a time, even for two presses before the screen is redrawn.
  const payRunning = useRef(false);

  /** The row of what the clip can add, open under the line of how long is left. */
  const [trayOpen, setTrayOpen] = useState(false);
  const trayId = useId();
  const clip = useRef<HTMLButtonElement>(null);
  const attachBusy = sending || preparing;
  const trayShown = trayOpen && !attachBusy;

  // A press anywhere else closes the row, as a menu would.
  useEffect(() => {
    if (!trayShown) return;
    const away = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (document.getElementById(trayId)?.contains(target)) return;
      if (clip.current?.contains(target)) return;
      setTrayOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [trayShown, trayId]);

  const closeTray = () => {
    setTrayOpen(false);
    clip.current?.focus();
  };

  /** What a choice of the row does: open the file picker for that kind, the link field, the payment link's list or the template window. */
  const choose = (choice: AttachChoice) => {
    setTrayOpen(false);
    if (choice === "link") {
      setPayOpen(false);
      setLink({ text: "", invalid: false });
      return;
    }
    if (choice === "payLink") {
      setLink(null);
      setPayNotice(null);
      setPayOpen(true);
      return;
    }
    if (choice === "template") {
      setTemplateOpen(true);
      return;
    }
    const input = picker.current;
    if (!input) return;
    input.accept = {
      image: "image/*,.heic",
      document: "application/pdf,.pdf",
      audio: "audio/*,.mp3,.m4a,.aac,.amr,.ogg,.opus",
    }[choice];
    input.click();
  };

  const addLink = () => {
    if (!link) return;
    const url = linkToInsert(link.text);
    if (!url) {
      setLink({ ...link, invalid: true });
      return;
    }
    onDraft(draftWithLink(draft, url));
    setLink(null);
    document.getElementById(textareaId)?.focus();
  };

  /**
   * Makes the link for a booking: the text goes into the draft (by the
   * screen, which knows the conversation) and the list closes with the focus
   * back on the box; a refusal stays on the list, said in a line.
   */
  const makePayLink = async (bookingId: string) => {
    if (!payLink || payRunning.current) return;
    payRunning.current = true;
    setPayBusy(bookingId);
    setPayNotice(null);
    let outcome: PayLinkOutcome;
    try {
      outcome = await payLink.onCreate(bookingId);
    } catch {
      outcome = { ok: false, notice: "unknown" };
    }
    payRunning.current = false;
    setPayBusy(null);
    if (outcome.ok) {
      setPayOpen(false);
      document.getElementById(textareaId)?.focus();
    } else {
      setPayNotice(outcome.notice);
    }
  };

  const closePayLink = () => {
    setPayOpen(false);
    setPayNotice(null);
    clip.current?.focus();
  };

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

  /** The words under a photo or a PDF: the draft, when it fits a caption. */
  const caption = picked && picked.kind !== "audio" ? draft.trim() : "";
  const captionTooLong = Array.from(caption).length > CAPTION_MAX;
  const canSendFile =
    picked !== null &&
    !preparing &&
    !sending &&
    !captionTooLong &&
    onSendFile !== undefined;

  const submit = () => {
    // A link being made is about to go into the draft: nothing is sent
    // meanwhile, or the send could clear the text that is about to arrive.
    if (payBusy !== null) return;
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
    <>
      <form
        className="border-sand-200 flex flex-col gap-2 border-t bg-white px-4 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {/* How long is left, at the top on the left (the owner's choice,
            2026-12-07), and under it the row the clip opens. */}
        <p className="text-petroleum-400 text-center text-xs">
          {state.hours > 0
            ? t("windowLeft", { hours: state.hours, minutes: state.minutes })
            : t("windowLeftMinutes", { minutes: state.minutes })}
        </p>
        {trayShown && (
          <AttachTray
            id={trayId}
            files={onSendFile !== undefined}
            templates={template !== undefined}
            payLink={payLink !== undefined}
            onChoose={choose}
            onClose={closeTray}
          />
        )}
        {payOpen && payLink && (
          <PayLinkPicker
            bookings={payLink.bookings}
            busyId={payBusy}
            disabled={sending}
            notice={payNotice}
            locale={locale}
            onPick={(bookingId) => void makePayLink(bookingId)}
            onCancel={closePayLink}
          />
        )}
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
        {link && (
          <div className="bg-sand-100 flex flex-wrap items-center gap-2 rounded-2xl p-2">
            <input
              type="url"
              autoFocus
              value={link.text}
              onChange={(event) =>
                setLink({ text: event.target.value, invalid: false })
              }
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  // Enter adds the address; it never sends the message.
                  event.preventDefault();
                  addLink();
                }
                if (event.key === "Escape") {
                  event.preventDefault();
                  setLink(null);
                }
              }}
              aria-label={t("link.label")}
              aria-invalid={link.invalid || undefined}
              placeholder={t("link.placeholder")}
              autoComplete="off"
              spellCheck={false}
              className="text-petroleum-700 border-sand-300 min-w-0 flex-1 rounded-full border bg-white px-4 py-2 text-sm outline-none aria-[invalid=true]:border-red-400"
            />
            <button
              type="button"
              onClick={addLink}
              className="bg-petroleum-700 hover:bg-petroleum-800 h-9 rounded-full px-4 text-sm font-medium text-white"
            >
              {t("link.add")}
            </button>
            <button
              type="button"
              onClick={() => setLink(null)}
              className="text-petroleum-500 hover:bg-sand-200 h-9 rounded-full px-3 text-sm"
            >
              {t("link.cancel")}
            </button>
            {link.invalid && (
              <p role="alert" className="w-full px-2 text-xs text-red-600">
                {t("link.invalid")}
              </p>
            )}
          </div>
        )}
        {/* One box holds the three: the clip, the text and Send (the owner's
          choice, 2026-12-07). The border is the box's, so the text has none of
          its own and the box lights up while the text has the focus. */}
        <div className="border-sand-300 focus-within:border-petroleum-500 flex items-end gap-1.5 rounded-[1.75rem] border bg-white p-1.5">
          {onSendFile && (
            <input
              ref={picker}
              type="file"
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
          )}
          <AttachButton
            buttonRef={clip}
            open={trayShown}
            disabled={attachBusy}
            trayId={trayId}
            onToggle={() => setTrayOpen((was) => !was)}
          />
          <textarea
            id={textareaId}
            ref={inputRef}
            value={draft}
            rows={1}
            aria-label={t("label")}
            placeholder={
              picked && picked.kind !== "audio"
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
            disabled={payBusy !== null || (picked ? !canSendFile : !check.ok)}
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
      {templateOpen && template && (
        <TemplateDialog
          title={t("templateDialog.title")}
          closeLabel={tCommon("close")}
          onClose={() => setTemplateOpen(false)}
        >
          <TemplateSlot
            conversationId={conversationId}
            sending={template.sending}
            notice={template.notice}
            onSend={async (input) => {
              const done = await template.onSend(input);
              if (done === "accepted") setTemplateOpen(false);
              return done;
            }}
          />
        </TemplateDialog>
      )}
    </>
  );
}
