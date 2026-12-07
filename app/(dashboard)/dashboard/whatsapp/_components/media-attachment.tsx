"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { mediaResolver } from "../_lib/media-browser";
import { openFile } from "../_lib/media-open";
import { mediaPlan, type MediaPlan } from "../_lib/media-plan";
import type { MessageView } from "@/lib/whatsapp/inbox/types";

/**
 * The file of a message, as the thread shows it.
 *
 * What a client sends is DATA: nothing here draws it as markup. A picture, a
 * sound or a video of a type a browser plays safely is drawn from an address
 * the server signs for 60 seconds (asked for once and reused for 45:
 * `media-url.ts`); anything else (a document, a type the browser could run) is
 * a button, and the address is asked for when it is pressed, so a thread full
 * of documents signs nothing until somebody opens one. A file that is not in
 * the private store yet says where its copy stands; it fills in by itself when
 * the copy is made (the thread is read again every few seconds).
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
  plan,
  message,
}: {
  plan: Extract<MediaPlan, { kind: "image" | "audio" | "video" }>;
  message: MessageView;
}) {
  const t = useTranslations("dashboard.whatsappInbox.media");
  const { address, failed } = useAddress(message.id);

  if (address.status === "loading") return <Note>{t("loading")}</Note>;
  if (address.status === "error") return <Note>{t("error")}</Note>;

  if (plan.kind === "image") {
    return (
      // A plain <img>: the address is signed, private and lives 60 seconds, so
      // it must not go through the image optimiser (which would fetch and keep
      // a copy of a client's photo under a public address).
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={address.url}
        alt={t("image")}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={failed}
        className="max-h-72 max-w-full rounded-xl object-contain"
      />
    );
  }
  if (plan.kind === "audio") {
    return (
      <audio
        controls
        preload="none"
        src={address.url}
        aria-label={t("audio")}
        onError={failed}
        className="max-w-full"
      />
    );
  }
  return (
    <video
      controls
      preload="metadata"
      src={address.url}
      aria-label={t("video")}
      onError={failed}
      className="max-h-72 max-w-full rounded-xl"
    />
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

export function MediaAttachment({ message }: { message: MessageView }) {
  const t = useTranslations("dashboard.whatsappInbox.media");
  const plan = mediaPlan(message.media);

  switch (plan.kind) {
    case "none":
      return null;
    case "pending":
      return <Note>{t("pending")}</Note>;
    case "failed":
      return <Note>{t("failed")}</Note>;
    case "too_large":
      return <Note>{t("tooLarge")}</Note>;
    case "file":
      return <FileButton plan={plan} message={message} />;
    default:
      return <Drawn plan={plan} message={message} />;
  }
}
