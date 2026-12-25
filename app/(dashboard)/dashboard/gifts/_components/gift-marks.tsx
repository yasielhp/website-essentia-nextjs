import type { GiftCardView } from "@/lib/gifts/admin";
import type { GiftCopy } from "../_lib/copy";
import { isUnpaid, noticesOf, statusLabel } from "../_lib/view";

/** The mark of a card, as the table and the card's page both draw it. */

const PILL =
  "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";

/** The colour of each state; one the screen does not know is plain. */
const TONE: Record<string, string> = {
  paid: "bg-petroleum-50 text-petroleum-700",
  delivered: "bg-green-100 text-green-800",
  redeemed: "bg-sand-200 text-petroleum-700",
  cancelled: "bg-red-100 text-red-700",
};

/** The state; an order nobody paid is pending. */
export function StatusMark({
  card,
  copy,
}: {
  card: Pick<GiftCardView, "status">;
  copy: GiftCopy;
}) {
  return (
    <span
      className={`${PILL} ${
        isUnpaid(card)
          ? "bg-yellow-100 text-yellow-800"
          : (TONE[card.status] ?? "bg-sand-100 text-petroleum-500")
      }`}
    >
      {statusLabel(copy, card.status)}
    </span>
  );
}

/** Whatever about the card needs a person, a line each; nothing when nothing does. */
export function Notices({
  card,
  copy,
  locale,
  className = "",
}: {
  card: GiftCardView;
  copy: GiftCopy;
  locale: "es" | "en";
  className?: string;
}) {
  const notices = noticesOf(copy, card, locale);
  if (notices.length === 0) return null;
  return (
    <div className={`flex flex-col gap-1 text-xs text-yellow-800 ${className}`}>
      {notices.map((notice) => (
        <span key={notice}>{notice}</span>
      ))}
    </div>
  );
}
