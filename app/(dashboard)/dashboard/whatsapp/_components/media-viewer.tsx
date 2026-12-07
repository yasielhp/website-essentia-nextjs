"use client";

import { useEffect, useRef, useState } from "react";
import { IconX } from "@/components/ui/icons";
import { mediaResolver } from "../_lib/media-browser";

/**
 * A photo or a video of the thread, large, over the page: opened by pressing
 * it in the conversation and closed with its button, Escape or a click on the
 * dark around it (the owner's request, 2026-12-07).
 *
 * It asks for an address of its own when it opens: the one the thread drew the
 * small picture with is good for 60 seconds, and somebody may press a photo
 * long after that. A file is DATA: it is drawn by an `<img>` or a `<video>`,
 * never as markup, from our own private store, with no referrer.
 */
export function MediaViewer({
  messageId,
  kind,
  label,
  closeLabel,
  loadingLabel,
  errorLabel,
  onClose,
}: {
  messageId: string;
  kind: "image" | "video";
  /** What the dialog is, for a screen reader, and the picture's own words. */
  label: string;
  closeLabel: string;
  loadingLabel: string;
  errorLabel: string;
  onClose: () => void;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  const [address, setAddress] = useState<
    | { status: "loading" }
    | { status: "ready"; url: string }
    | { status: "error" }
  >({ status: "loading" });

  useEffect(() => {
    let alive = true;
    void mediaResolver.resolve(messageId, { fresh: true }).then((result) => {
      if (!alive) return;
      setAddress(
        result.ok
          ? { status: "ready", url: result.value.url }
          : { status: "error" },
      );
    });
    return () => {
      alive = false;
    };
  }, [messageId]);

  useEffect(() => {
    const before =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closeButton.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") close.current();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus();
    };
  }, []);

  return (
    <div
      ref={overlay}
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onClick={(event) => {
        if (event.target === overlay.current) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 sm:p-8"
    >
      <button
        ref={closeButton}
        type="button"
        onClick={onClose}
        aria-label={closeLabel}
        className="absolute top-4 right-4 rounded-full bg-white/10 p-2.5 text-white transition-colors hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
      >
        <IconX />
      </button>
      {address.status === "loading" && (
        <p role="status" className="text-sm text-white/80">
          {loadingLabel}
        </p>
      )}
      {address.status === "error" && (
        <p role="alert" className="text-sm text-white/80">
          {errorLabel}
        </p>
      )}
      {address.status === "ready" &&
        (kind === "image" ? (
          // A plain <img>, as in the thread: a signed, private address must
          // not go through the image optimiser.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={address.url}
            alt={label}
            // In view from the start, so it loads at once; said all the same,
            // as every picture of the inbox is (`screen-guard.test.ts`).
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setAddress({ status: "error" })}
            className="max-h-full max-w-full rounded-lg object-contain"
          />
        ) : (
          <video
            controls
            autoPlay
            playsInline
            src={address.url}
            aria-label={label}
            onError={() => setAddress({ status: "error" })}
            className="max-h-full max-w-full rounded-lg bg-black"
          />
        ))}
    </div>
  );
}
