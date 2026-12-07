import type { GiftCardView } from "@/lib/gifts/admin";
import { fill, type GiftCopy } from "../_lib/copy";

/**
 * The question that comes before a card is redeemed: which card, and the
 * booking made for it (optional). Presentational: it holds no state and calls
 * nothing; the list around it passes what to do. Enter in the field does not
 * submit anything (the list's own button is the only way to redeem).
 */
export function RedeemPanel({
  card,
  copy,
  bookingId,
  busy,
  onBookingId,
  onConfirm,
  onCancel,
}: {
  card: Pick<GiftCardView, "code">;
  copy: GiftCopy;
  bookingId: string;
  busy: boolean;
  onBookingId: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="border-sand-200 flex flex-col gap-3 rounded-2xl border p-4">
      <p className="text-petroleum-700 text-sm font-medium">
        {fill(copy.redeem.prompt, { code: card.code ?? "" })}
      </p>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-petroleum-700">{copy.redeem.bookingLabel}</span>
        <input
          type="text"
          value={bookingId}
          onChange={(event) => onBookingId(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
          className="border-sand-200 rounded-lg border px-3 py-2"
          autoComplete="off"
          spellCheck={false}
        />
        <span className="text-petroleum-400 text-xs">
          {copy.redeem.bookingHelp}
        </span>
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          className="bg-petroleum-700 rounded-full px-4 py-2 text-sm text-white disabled:opacity-50"
          disabled={busy}
          onClick={onConfirm}
        >
          {copy.redeem.confirm}
        </button>
        <button
          type="button"
          className="rounded-full border px-4 py-2 text-sm"
          disabled={busy}
          onClick={onCancel}
        >
          {copy.redeem.cancel}
        </button>
      </div>
    </div>
  );
}
