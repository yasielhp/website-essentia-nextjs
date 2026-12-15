"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { IconX } from "@/components/ui/icons";

/**
 * A sheet at the side of the screen, over a dimmed page: closed with its
 * button, Escape or a click outside it. The focus goes to the close button
 * when it opens and back to where it was when it closes.
 *
 * It began as the WhatsApp inbox's contact sheet (2026-12-07, in the shape of
 * the calendar's `event-sheet.tsx`); the transactions page opens a payment in
 * the same sheet (2026-12-15), so it lives here and `ContactSheet` draws it.
 */
export function SideSheet({
  label,
  title,
  closeLabel,
  onClose,
  children,
}: {
  /** What the dialog is, for a screen reader. */
  label: string;
  /** The sheet's heading. */
  title: string;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const overlay = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  // The latest `onClose`, so the listeners are set once: a parent that draws
  // again every few seconds (the inbox polls) must not move the focus back to
  // the close button with a new function each time.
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
        <div className="border-sand-200 flex items-center justify-between gap-4 border-b px-6 py-4">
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
        <div className="bg-sand-50 flex-1 px-4 py-4">{children}</div>
      </aside>
    </div>
  );
}
