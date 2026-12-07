"use client";

import { useTranslations } from "next-intl";
import { kindLabel } from "@/lib/whatsapp/inbox/preview";
import type { MessageView } from "@/lib/whatsapp/inbox/types";
import type { SupportedLocale } from "@/utils/format";
import { deliveryView, type Tick } from "../_lib/thread";
import { clockOf } from "../_lib/times";
import { MediaAttachment } from "./media-attachment";

/**
 * One message of the thread. Hers are on the left, what the team sent on the
 * right, with the ticks under it.
 *
 * EVERY STRING IS DRAWN AS TEXT. What a client writes (her message, a file's
 * name, her name), what Meta answers (the reason a send failed) and what the
 * database holds reach this component as plain strings and leave it as text
 * nodes: React escapes them, nothing here builds markup from them, and no
 * address in a message is turned into a link (an address a stranger writes is
 * for the team to read, not to open by a click).
 */

/** The kinds of message that are drawn by their file and their caption alone. */
const SELF_EXPLAINING = new Set([
  "text",
  "image",
  "audio",
  "video",
  "document",
]);

function Ticks({ tick, label }: { tick: Tick; label: string }) {
  if (tick === "none") return null;
  const stroke = "currentColor";
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`inline-flex items-center ${tick === "read" ? "text-green-300" : ""} ${tick === "failed" ? "text-red-300" : ""}`}
    >
      {tick === "sending" && (
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="8" stroke={stroke} strokeWidth="2" />
          <path
            d="M12 8v4l3 2"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      )}
      {tick === "sent" && (
        <svg
          width="16"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="m5 12.5 4.5 4.5L19 7.5"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      {(tick === "delivered" || tick === "read") && (
        <svg
          width="20"
          height="14"
          viewBox="0 0 28 24"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="m3 12.5 4.5 4.5L17 7.5"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="m12 16.5 1 1L23 7.5"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      {tick === "failed" && (
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="9" stroke={stroke} strokeWidth="2" />
          <path
            d="M12 7.5v6M12 16.5v.01"
            stroke={stroke}
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      )}
    </span>
  );
}

export function MessageBubble({
  message,
  locale,
  onWriteAgain,
}: {
  message: MessageView;
  locale: SupportedLocale;
  /** «Write it again»: puts the text of a message that may not have arrived back in the box. */
  onWriteAgain?: (text: string) => void;
}) {
  const t = useTranslations("dashboard.whatsappInbox.bubble");
  const out = message.direction === "out";
  const delivery = deliveryView(message);
  const text = message.text && message.text.trim() !== "" ? message.text : null;
  const author =
    message.author === "agent"
      ? t("authorAgent")
      : message.author === "system"
        ? t("authorSystem")
        : null;
  const showKind = !SELF_EXPLAINING.has(message.kind);

  return (
    <div className={`flex ${out ? "justify-end" : "justify-start"}`}>
      <div
        data-direction={message.direction}
        className={`flex max-w-[85%] flex-col gap-1.5 rounded-2xl px-3.5 py-2 text-sm sm:max-w-[75%] ${
          out
            ? "bg-petroleum-700 rounded-br-md text-white"
            : "border-sand-200 text-petroleum-700 rounded-bl-md border bg-white"
        }`}
      >
        {author && (
          <span className="text-xs font-medium opacity-75">{author}</span>
        )}
        {showKind && (
          <span className="text-xs font-medium tracking-wide uppercase opacity-75">
            {kindLabel(message.kind, locale)}
          </span>
        )}
        <MediaAttachment message={message} />
        {text && (
          <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{text}</p>
        )}
        <div
          className={`flex items-center justify-end gap-1.5 text-[11px] ${out ? "text-white/70" : "text-petroleum-300"}`}
        >
          <time dateTime={message.at}>{clockOf(message.at, locale)}</time>
          <Ticks
            tick={delivery.tick}
            label={t(
              `ticks.${delivery.tick === "none" ? "sent" : delivery.tick}`,
            )}
          />
        </div>
        {delivery.tick === "failed" && (
          <div
            className="flex flex-col items-end gap-1 text-xs text-red-200"
            role="alert"
          >
            <span>
              {delivery.unconfirmed ? t("unconfirmed") : t("failedPrefix")}
            </span>
            {delivery.reason && (
              <span className="[overflow-wrap:anywhere] opacity-80">
                {delivery.reason}
              </span>
            )}
            {/* Only a text goes back into the box: a template is chosen again, from the picker. */}
            {onWriteAgain && text && message.kind === "text" && (
              <button
                type="button"
                onClick={() => onWriteAgain(text)}
                className="rounded-full border border-white/40 px-2.5 py-1 text-white hover:bg-white/10"
              >
                {t("retry")}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
