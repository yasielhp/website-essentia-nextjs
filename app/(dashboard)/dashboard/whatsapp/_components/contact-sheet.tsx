"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { IconX } from "@/components/ui/icons";

/**
 * Who she is, in a sheet at the side: opened from her name at the top of the
 * thread and closed with its button, Escape or a click outside it. Until the
 * owner asked for this (2026-12-07) the same details sat open above every
 * conversation and pushed the messages down the screen.
 *
 * It is the calendar's sheet in shape (`event-sheet.tsx`). The focus goes to
 * the close button when it opens and back to where it was when it closes.
 */
export function ContactSheet({
  label,
  title,
  subtitle,
  closeLabel,
  onClose,
  children,
}: {
  /** What the dialog is, for a screen reader («Ficha»). */
  label: string;
  /** Her name, as the thread shows it: a stranger's text, drawn as text. */
  title: string;
  subtitle: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  // The latest `onClose`, so the listeners are set once: the thread is read
  // again every few seconds, and a new function each time must not move the
  // focus back to the close button.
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
      className="fixed inset-0 z-50 flex justify-end bg-black/40"
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="animate-slide-in-right border-sand-200 flex h-full w-full max-w-md flex-col overflow-y-auto border-l bg-white shadow-xl"
      >
        <div className="border-sand-200 flex items-start justify-between gap-4 border-b px-6 py-4">
          <div className="min-w-0">
            <h2 className="font-display text-petroleum-700 text-xl [overflow-wrap:anywhere]">
              {title}
            </h2>
            <p className="text-petroleum-400 mt-0.5 text-sm">{subtitle}</p>
          </div>
          <button
            ref={closeButton}
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="text-petroleum-300 hover:text-petroleum-500 focus-visible:ring-petroleum-500 mt-1 shrink-0 rounded-full p-1 transition-colors focus-visible:ring-2 focus-visible:outline-none"
          >
            <IconX />
          </button>
        </div>
        <div className="bg-sand-50 flex-1 px-4 py-4">{children}</div>
      </aside>
    </div>
  );
}
