"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { IconX } from "@/components/ui/icons";

/**
 * A window over the page for what has to be done with care: here, choosing and
 * filling a template (it costs money and cannot be taken back). Closed with its
 * button, Escape or a click on the dark around it; the focus goes to the close
 * button when it opens and back to where it was when it closes.
 */
export function TemplateDialog({
  title,
  closeLabel,
  onClose,
  children,
}: {
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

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
      role="presentation"
      onClick={(event) => {
        if (event.target === overlay.current) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
      >
        <div className="border-sand-200 flex items-center justify-between gap-4 border-b px-5 py-4">
          <h2 className="font-display text-petroleum-700 text-xl">{title}</h2>
          <button
            ref={closeButton}
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="text-petroleum-300 hover:text-petroleum-500 focus-visible:ring-petroleum-500 shrink-0 rounded-full p-1 transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <IconX />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
