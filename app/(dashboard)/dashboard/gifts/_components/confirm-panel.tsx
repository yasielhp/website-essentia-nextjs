import type { ReactNode } from "react";

/**
 * The question that comes before a card is cancelled or put back: which card,
 * what it does, and the two buttons. Presentational: it holds no state and
 * calls nothing; the list around it passes what to do (the same way as
 * `redeem-panel.tsx`, which also asks for a booking and so has its own).
 *
 * `warning` is a line that needs a person's eye before pressing (the
 * withdrawal days have passed): it is drawn apart, in the colour the table's
 * notices use.
 */
export function ConfirmPanel({
  title,
  body,
  warning,
  confirmLabel,
  backLabel,
  busy,
  onConfirm,
  onBack,
}: {
  title: string;
  body: ReactNode;
  warning?: string | null;
  confirmLabel: string;
  backLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onBack: () => void;
}) {
  return (
    <div
      className="border-sand-200 flex flex-col gap-3 rounded-2xl border p-4"
      role="group"
      aria-label={title}
    >
      <p className="text-petroleum-700 text-sm font-medium">{title}</p>
      <p className="text-petroleum-500 text-sm">{body}</p>
      {warning ? (
        <p role="note" className="text-sm text-yellow-800">
          {warning}
        </p>
      ) : null}
      <div className="flex gap-2">
        <button
          type="button"
          className="bg-petroleum-700 rounded-full px-4 py-2 text-sm text-white disabled:opacity-50"
          disabled={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          className="rounded-full border px-4 py-2 text-sm"
          disabled={busy}
          onClick={onBack}
        >
          {backLabel}
        </button>
      </div>
    </div>
  );
}
