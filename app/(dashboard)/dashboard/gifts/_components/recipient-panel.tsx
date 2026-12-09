import type { GiftCardView } from "@/lib/gifts/admin";
import { GIFT_EMAIL_MAX } from "@/lib/gifts/schema";
import { fill, type GiftCopy } from "../_lib/copy";

/**
 * The question that comes before a card's delivery address is corrected:
 * which card, and the right address. Presentational: it holds no state and
 * calls nothing; the list around it passes what to do. Enter in the field does
 * not submit anything (the list's own button is the only way to save), and the
 * address is judged again on the server with the purchase's own rule.
 */
export function RecipientPanel({
  card,
  copy,
  email,
  busy,
  onEmail,
  onConfirm,
  onBack,
}: {
  card: Pick<GiftCardView, "code">;
  copy: GiftCopy;
  email: string;
  busy: boolean;
  onEmail: (value: string) => void;
  onConfirm: () => void;
  onBack: () => void;
}) {
  return (
    <div className="border-sand-200 flex flex-col gap-3 rounded-2xl border p-4">
      <p className="text-petroleum-700 text-sm font-medium">
        {fill(copy.recipient.prompt, { code: card.code ?? "" })}
      </p>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-petroleum-700">{copy.recipient.label}</span>
        <input
          type="email"
          value={email}
          onChange={(event) => onEmail(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.preventDefault();
          }}
          className="border-sand-200 rounded-lg border px-3 py-2"
          autoComplete="off"
          spellCheck={false}
          maxLength={GIFT_EMAIL_MAX}
        />
        <span className="text-petroleum-400 text-xs">
          {copy.recipient.help}
        </span>
      </label>
      <div className="flex gap-2">
        <button
          type="button"
          className="bg-petroleum-700 rounded-full px-4 py-2 text-sm text-white disabled:opacity-50"
          disabled={busy}
          onClick={onConfirm}
        >
          {copy.recipient.confirm}
        </button>
        <button
          type="button"
          className="rounded-full border px-4 py-2 text-sm"
          disabled={busy}
          onClick={onBack}
        >
          {copy.recipient.back}
        </button>
      </div>
    </div>
  );
}
