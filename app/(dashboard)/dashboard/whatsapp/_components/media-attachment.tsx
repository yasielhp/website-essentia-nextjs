"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { mediaResolver } from "../_lib/media-browser";
import { inboxApi } from "../_lib/client";
import { openFile } from "../_lib/media-open";
import { mediaPlan, type MediaPlan } from "../_lib/media-plan";
import { retryNote, type RetryNote } from "../_lib/media-retry";
import type { MessageView } from "@/lib/whatsapp/inbox/types";
import { AudioPlayer } from "./audio-player";
import { MediaViewer } from "./media-viewer";
import { LoadingRegion } from "@/components/dashboard/skeletons";

/**
 * The file of a message, as the thread shows it.
 *
 * What a client sends is DATA: nothing here draws it as markup. A picture or
 * a video of a type a browser plays safely is drawn from an address the server
 * signs for 60 seconds (asked for once and reused for 45: `media-url.ts`), and
 * pressing it shows it large over the page (`media-viewer.tsx`); a sound has
 * the inbox's own player (`audio-player.tsx`), which asks for its address only
 * when play is pressed; anything else (a document, a type the browser could run) is
 * a button, and the address is asked for when it is pressed, so a thread full
 * of documents signs nothing until somebody opens one. A file that is not in
 * the private store yet says where its copy stands; it fills in by itself when
 * the copy is made (the thread is read again every few seconds). A copy that
 * is `pending` or `failed` has a «Reintentar»: the cron takes the pending ones
 * on its own, and a failed one (Meta no longer has it, a host not on the list)
 * would otherwise never be copied again, with Meta dropping the file after
 * 7 days.
 */

type Address =
  | { status: "loading" }
  | { status: "ready"; url: string }
  | { status: "error" };

/**
 * The address of a file drawn in the page. A file whose address stops working
 * (it was good for 60 seconds, and a page left open can outlive that) gets ONE
 * new address when the browser says it could not load it; after that it says
 * so.
 */
function useAddress(messageId: string) {
  const [round, setRound] = useState(0);
  const [held, setHeld] = useState<{ round: number; address: Address } | null>(
    null,
  );
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    let alive = true;
    void mediaResolver
      .resolve(messageId, { fresh: round > 0 })
      .then((result) => {
        if (!alive) return;
        setHeld({
          round,
          address: result.ok
            ? { status: "ready", url: result.value.url }
            : { status: "error" },
        });
      });
    return () => {
      alive = false;
    };
  }, [messageId, round]);

  const failed = useCallback(() => {
    mediaResolver.forget(messageId);
    if (round === 0) setRound(1);
    else setGaveUp(true);
  }, [messageId, round]);

  const address: Address = gaveUp
    ? { status: "error" }
    : held && held.round === round
      ? held.address
      : { status: "loading" };
  return { address, failed };
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs italic opacity-80" role="status">
      {children}
    </p>
  );
}

function Drawn({
  kind,
  message,
}: {
  kind: "image" | "video";
  message: MessageView;
}) {
  const t = useTranslations("dashboard.whatsappInbox.media");
  const tCommon = useTranslations("dashboard.common");
  const { address, failed } = useAddress(message.id);
  // Pressed, it is shown large over the page (`MediaViewer`).
  const [large, setLarge] = useState(false);

  if (address.status === "loading") {
    return (
      <LoadingRegion label={t("loading")}>
        <div className="bg-sand-100 h-40 w-56 max-w-full animate-pulse rounded-xl" />
      </LoadingRegion>
    );
  }
  if (address.status === "error") return <Note>{t("error")}</Note>;

  const viewer = large && (
    <MediaViewer
      messageId={message.id}
      kind={kind}
      label={kind === "image" ? t("viewerImage") : t("viewerVideo")}
      closeLabel={tCommon("close")}
      loadingLabel={t("loading")}
      errorLabel={t("error")}
      onClose={() => setLarge(false)}
    />
  );
  const FRAME =
    "focus-visible:ring-petroleum-500 relative block max-w-full cursor-zoom-in overflow-hidden rounded-xl focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none";

  if (kind === "image") {
    return (
      <>
        <button
          type="button"
          onClick={() => setLarge(true)}
          aria-label={t("enlarge")}
          aria-haspopup="dialog"
          className={FRAME}
        >
          {/* A plain <img>: the address is signed, private and lives 60
              seconds, so it must not go through the image optimiser (which
              would fetch and keep a copy of a client's photo under a public
              address). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={address.url}
            alt={t("image")}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={failed}
            className="max-h-72 max-w-full rounded-xl object-contain"
          />
        </button>
        {viewer}
      </>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => setLarge(true)}
        aria-label={t("playVideo")}
        aria-haspopup="dialog"
        className={FRAME}
      >
        {/* Its first frame, still and silent: it plays large, in the viewer. */}
        <video
          muted
          playsInline
          preload="metadata"
          src={address.url}
          aria-label={t("video")}
          onError={failed}
          className="max-h-72 max-w-full rounded-xl bg-black"
        />
        <span
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center bg-black/25"
        >
          <span className="text-petroleum-700 flex size-12 items-center justify-center rounded-full bg-white/90 shadow">
            <svg
              viewBox="0 0 24 24"
              className="size-5 translate-x-px"
              fill="currentColor"
            >
              <path d="M8 5.14v13.72a1 1 0 0 0 1.5.86l11-6.86a1 1 0 0 0 0-1.72l-11-6.86A1 1 0 0 0 8 5.14Z" />
            </svg>
          </span>
        </span>
      </button>
      {viewer}
    </>
  );
}

function FileButton({
  plan,
  message,
}: {
  plan: Extract<MediaPlan, { kind: "file" }>;
  message: MessageView;
}) {
  const t = useTranslations("dashboard.whatsappInbox.media");
  const [state, setState] = useState<"idle" | "busy" | "error">("idle");
  const name = plan.name && plan.name.trim() !== "" ? plan.name : t("file");

  const open = () => {
    setState("busy");
    void mediaResolver.resolve(message.id, { fresh: true }).then((result) => {
      if (!result.ok) {
        setState("error");
        return;
      }
      setState("idle");
      // A document that is not shown in the browser comes with a download
      // header: it is downloaded from this tab without leaving the page, and
      // only a PDF gets a new tab (`openFile` says why the answer of
      // `window.open` is never read).
      openFile(result.value.url, plan.inline, {
        open: (url) => void window.open(url, "_blank", "noopener,noreferrer"),
        assign: (url) => window.location.assign(url),
      });
    });
  };

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={open}
        disabled={state === "busy"}
        className="border-sand-300 text-petroleum-700 hover:bg-sand-50 inline-flex max-w-full items-center gap-2 rounded-xl border bg-white px-3 py-2 text-left text-sm disabled:opacity-60"
      >
        <span className="truncate [overflow-wrap:anywhere]">{name}</span>
        <span className="text-petroleum-400 shrink-0 text-xs">
          {plan.inline ? t("open") : t("download")}
        </span>
      </button>
      {state === "error" && <Note>{t("error")}</Note>}
    </div>
  );
}

/** What the notes under a file that is not copied yet say, by what happened when it was asked for again. */
type Retry = { status: "idle" } | { status: "busy" } | { status: RetryNote };

function NotCopied({
  message,
  note,
}: {
  message: MessageView;
  /** What the copy's state says before anybody asks again. */
  note: string;
}) {
  const t = useTranslations("dashboard.whatsappInbox.media");
  const [retry, setRetry] = useState<Retry>({ status: "idle" });

  const again = () => {
    setRetry({ status: "busy" });
    void inboxApi
      .retryMedia(message.id)
      .then((result) => setRetry({ status: retryNote(result) }));
  };

  const words: Record<RetryNote, string> = {
    stored: t("retryDone"),
    pending: t("retryPending"),
    failed: t("retryFailed"),
    tooLarge: t("tooLarge"),
    error: t("retryError"),
  };
  const line =
    retry.status === "idle"
      ? note
      : retry.status === "busy"
        ? t("retrying")
        : words[retry.status];
  // Saved, or too large for ever: nothing is left to ask for.
  const done = retry.status === "stored" || retry.status === "tooLarge";

  return (
    <div className="flex flex-col items-start gap-1">
      <Note>{line}</Note>
      {!done && (
        <button
          type="button"
          onClick={again}
          disabled={retry.status === "busy"}
          className="border-sand-300 text-petroleum-700 hover:bg-sand-50 inline-flex items-center rounded-full border bg-white px-3 py-1 text-xs disabled:opacity-60"
        >
          {t("retry")}
        </button>
      )}
    </div>
  );
}

export function MediaAttachment({ message }: { message: MessageView }) {
  const t = useTranslations("dashboard.whatsappInbox.media");
  const plan = mediaPlan(message.media);

  switch (plan.kind) {
    case "none":
      return null;
    case "pending":
      return <NotCopied message={message} note={t("pending")} />;
    case "failed":
      return <NotCopied message={message} note={t("failed")} />;
    case "too_large":
      return <Note>{t("tooLarge")}</Note>;
    case "file":
      return <FileButton plan={plan} message={message} />;
    default:
      return plan.kind === "audio" ? (
        <AudioPlayer messageId={message.id} />
      ) : (
        <Drawn kind={plan.kind} message={message} />
      );
  }
}
