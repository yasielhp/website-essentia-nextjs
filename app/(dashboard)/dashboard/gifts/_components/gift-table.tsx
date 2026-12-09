import type { GiftCardView } from "@/lib/gifts/admin";
import { formatLongDate } from "@/utils/format";
import type { GiftCopy } from "../_lib/copy";
import {
  canCancel,
  canEditRecipient,
  canRedeem,
  canRestore,
  canResend,
  deliveryLabel,
  noticesOf,
  restoreFlag,
  statusLabel,
} from "../_lib/view";

/**
 * The cards, as a table. Presentational: it holds no state and calls nothing;
 * the list around it (`gift-list.tsx`) passes what to do. Everything a client
 * or the buyer typed (names, addresses) is drawn as TEXT, never as markup or a
 * link. The dedication is not here: the list does not carry it.
 */
export function GiftTable({
  cards,
  copy,
  locale,
  busyId,
  onRedeem,
  onResend,
  onCancel,
  onRestore,
  onEditRecipient,
}: {
  cards: GiftCardView[];
  copy: GiftCopy;
  locale: "es" | "en";
  /** The card an action is running on: its buttons wait. */
  busyId: string | null;
  onRedeem: (card: GiftCardView) => void;
  onResend: (card: GiftCardView) => void;
  onCancel: (card: GiftCardView) => void;
  onRestore: (card: GiftCardView) => void;
  onEditRecipient: (card: GiftCardView) => void;
}) {
  const c = copy.columns;
  return (
    <div className="overflow-x-auto">
      <table className="text-petroleum-700 w-full min-w-[56rem] text-left text-sm">
        <thead>
          <tr className="text-petroleum-400 border-sand-200 border-b text-xs uppercase">
            {[
              c.code,
              c.treatment,
              c.from,
              c.to,
              c.status,
              c.delivery,
              c.expires,
              c.notes,
              c.actions,
            ].map((label) => (
              <th key={label} scope="col" className="px-3 py-2 font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {cards.map((card) => (
            <tr
              key={card.id}
              className="border-sand-100 border-b align-top"
              data-gift-id={card.id}
            >
              <td className="px-3 py-3 font-mono whitespace-nowrap">
                {card.code ?? "—"}
                <span className="text-petroleum-400 block font-sans text-xs">
                  {card.redsysOrder}
                </span>
              </td>
              <td className="px-3 py-3">
                {card.treatmentName}
                <span className="text-petroleum-400 block text-xs">
                  {card.minutes} min
                </span>
              </td>
              <td className="px-3 py-3">
                {card.senderName}
                <span className="text-petroleum-400 block text-xs">
                  {card.senderEmail}
                </span>
              </td>
              <td className="px-3 py-3">
                {card.recipientName}
                <span className="text-petroleum-400 block text-xs">
                  {card.recipientEmail}
                </span>
              </td>
              <td className="px-3 py-3 whitespace-nowrap">
                {statusLabel(copy, card.status)}
              </td>
              <td className="px-3 py-3">{deliveryLabel(copy, card, locale)}</td>
              <td className="px-3 py-3 whitespace-nowrap">
                {card.expiresOn ? formatLongDate(card.expiresOn, locale) : "—"}
              </td>
              <td className="px-3 py-3">
                {noticesOf(copy, card, locale).map((notice) => (
                  <p key={notice} className="text-xs text-yellow-800">
                    {notice}
                  </p>
                ))}
              </td>
              <td className="px-3 py-3 whitespace-nowrap">
                <div className="flex gap-2">
                  {canRedeem(card) ? (
                    <button
                      type="button"
                      className="text-petroleum-700 rounded-full border px-3 py-1 text-xs disabled:opacity-50"
                      disabled={busyId !== null}
                      onClick={() => onRedeem(card)}
                    >
                      {copy.redeem.action}
                    </button>
                  ) : null}
                  {canResend(card) ? (
                    <button
                      type="button"
                      className="text-petroleum-700 rounded-full border px-3 py-1 text-xs disabled:opacity-50"
                      disabled={busyId !== null}
                      onClick={() => onResend(card)}
                    >
                      {copy.resend.action}
                    </button>
                  ) : null}
                  {canEditRecipient(card) ? (
                    <button
                      type="button"
                      className="text-petroleum-700 rounded-full border px-3 py-1 text-xs disabled:opacity-50"
                      disabled={busyId !== null}
                      onClick={() => onEditRecipient(card)}
                    >
                      {copy.recipient.action}
                    </button>
                  ) : null}
                  {canRestore(card) ? (
                    <button
                      type="button"
                      className="text-petroleum-700 rounded-full border px-3 py-1 text-xs disabled:opacity-50"
                      disabled={busyId !== null}
                      onClick={() => onRestore(card)}
                    >
                      {copy.restore.action}
                    </button>
                  ) : null}
                  {restoreFlag(copy, card) ? (
                    <span
                      className="self-center text-xs font-medium whitespace-normal text-yellow-800"
                      data-restore-flag=""
                    >
                      {restoreFlag(copy, card)}
                    </span>
                  ) : null}
                  {canCancel(card) ? (
                    <button
                      type="button"
                      className="rounded-full border border-red-200 px-3 py-1 text-xs text-red-700 disabled:opacity-50"
                      disabled={busyId !== null}
                      onClick={() => onCancel(card)}
                    >
                      {copy.cancel.action}
                    </button>
                  ) : null}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
