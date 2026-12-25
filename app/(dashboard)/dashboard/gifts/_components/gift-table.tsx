import type { GiftCardView } from "@/lib/gifts/admin";
import { MobileRowCard } from "@/components/dashboard/mobile-row-card";
import { formatLongDate } from "@/utils/format";
import type { GiftCopy } from "../_lib/copy";
import {
  canCancel,
  canEditRecipient,
  canRedeem,
  canRestore,
  canResend,
  deliveryLabel,
  isUnpaid,
  noticesOf,
  paymentLabel,
  restoreFlag,
  statusLabel,
} from "../_lib/view";

const TH =
  "text-petroleum-400 px-5 py-3 text-left text-xs font-medium whitespace-nowrap";
const PILL =
  "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";
const ACTION =
  "text-petroleum-700 border-sand-300 rounded-full border px-3 py-1 text-xs disabled:opacity-50";

/** The colour of each state; one the screen does not know is plain. */
const TONE: Record<string, string> = {
  paid: "bg-petroleum-50 text-petroleum-700",
  delivered: "bg-green-100 text-green-800",
  redeemed: "bg-sand-200 text-petroleum-700",
  cancelled: "bg-red-100 text-red-700",
};

type Handlers = {
  onRedeem: (card: GiftCardView) => void;
  onResend: (card: GiftCardView) => void;
  onCancel: (card: GiftCardView) => void;
  onRestore: (card: GiftCardView) => void;
  onEditRecipient: (card: GiftCardView) => void;
};

/** Whether it is paid: an order the bank never charged is pending. */
function Payment({ card, copy }: { card: GiftCardView; copy: GiftCopy }) {
  const unpaid = isUnpaid(card);
  return (
    <span
      className={`${PILL} ${unpaid ? "bg-yellow-100 text-yellow-800" : "bg-green-100 text-green-800"}`}
    >
      {unpaid ? copy.payment.pending : copy.payment.paid}
    </span>
  );
}

/** The state (an unpaid card has none yet), and under it whatever about the card needs a person. */
function Status({
  card,
  copy,
  locale,
}: {
  card: GiftCardView;
  copy: GiftCopy;
  locale: "es" | "en";
}) {
  return (
    <>
      {isUnpaid(card) ? (
        <span className="text-petroleum-400 max-md:hidden">—</span>
      ) : (
        <span
          className={`${PILL} ${TONE[card.status] ?? "bg-sand-100 text-petroleum-500"}`}
        >
          {statusLabel(copy, card.status)}
        </span>
      )}
      {noticesOf(copy, card, locale).map((notice) => (
        <span
          key={notice}
          className="mt-1 block max-w-60 text-xs text-yellow-800"
        >
          {notice}
        </span>
      ))}
    </>
  );
}

/** What can be done with the card in its state; nothing when nothing can. */
function Actions({
  card,
  copy,
  busy,
  onRedeem,
  onResend,
  onCancel,
  onRestore,
  onEditRecipient,
}: Handlers & { card: GiftCardView; copy: GiftCopy; busy: boolean }) {
  const flag = restoreFlag(copy, card);
  const button = (
    label: string,
    onClick: (card: GiftCardView) => void,
    className = ACTION,
  ) => (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={() => onClick(card)}
    >
      {label}
    </button>
  );
  return (
    <div className="flex flex-wrap gap-2">
      {canRedeem(card) && button(copy.redeem.action, onRedeem)}
      {canResend(card) && button(copy.resend.action, onResend)}
      {canEditRecipient(card) && button(copy.recipient.action, onEditRecipient)}
      {canRestore(card) && button(copy.restore.action, onRestore)}
      {flag ? (
        <span
          className="self-center text-xs font-medium text-yellow-800"
          data-restore-flag=""
        >
          {flag}
        </span>
      ) : null}
      {canCancel(card) &&
        button(
          copy.cancel.action,
          onCancel,
          "rounded-full border border-red-200 px-3 py-1 text-xs text-red-700 disabled:opacity-50",
        )}
    </div>
  );
}

/**
 * The cards: a table on a wide screen and a list of cards on a phone, in the
 * white frame of the dashboard's other lists. With no cards the table is there
 * all the same, with its columns and a line that says so. Presentational: it
 * holds no state and calls nothing; the list around it (`gift-list.tsx`)
 * passes what to do. Everything a client or the buyer typed (names, addresses)
 * is drawn as TEXT, never as markup or a link. The dedication is not here: the
 * list does not carry it.
 */
export function GiftTable({
  cards,
  copy,
  locale,
  busyId,
  empty = copy.empty,
  ...handlers
}: Handlers & {
  cards: GiftCardView[];
  copy: GiftCopy;
  locale: "es" | "en";
  /** The card an action is running on: every button waits. */
  busyId: string | null;
  /** What the table says with nothing in it. */
  empty?: string;
}) {
  const c = copy.columns;
  const busy = busyId !== null;
  const expires = (card: GiftCardView) =>
    card.expiresOn ? formatLongDate(card.expiresOn, locale) : "—";

  return (
    <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
      <div className="hidden overflow-x-auto md:block">
        <table className="text-petroleum-700 w-full text-left text-sm">
          <thead>
            <tr className="border-sand-100 border-b">
              {[
                c.code,
                c.treatment,
                c.from,
                c.to,
                c.payment,
                c.status,
                c.delivery,
                c.expires,
                c.actions,
              ].map((label) => (
                <th key={label} scope="col" className={TH}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cards.length === 0 ? (
              <tr>
                <td
                  colSpan={9}
                  className="text-petroleum-400 px-5 py-16 text-center"
                >
                  {empty}
                </td>
              </tr>
            ) : null}
            {cards.map((card) => (
              <tr
                key={card.id}
                className="border-sand-100 border-b align-top last:border-0"
                data-gift-id={card.id}
              >
                <td className="px-5 py-3.5 font-mono whitespace-nowrap">
                  {card.code ?? "—"}
                  <span className="text-petroleum-400 block font-sans text-xs">
                    {paymentLabel(copy, card)}
                  </span>
                </td>
                <td className="px-5 py-3.5">
                  {card.treatmentName}
                  <span className="text-petroleum-400 block text-xs">
                    {card.minutes} min
                  </span>
                </td>
                <td className="px-5 py-3.5">
                  {card.senderName}
                  <span className="text-petroleum-400 block text-xs">
                    {card.senderEmail}
                  </span>
                </td>
                <td className="px-5 py-3.5">
                  {card.recipientName}
                  <span className="text-petroleum-400 block text-xs">
                    {card.recipientEmail}
                  </span>
                </td>
                <td className="px-5 py-3.5">
                  <Payment card={card} copy={copy} />
                </td>
                <td className="px-5 py-3.5">
                  <Status card={card} copy={copy} locale={locale} />
                </td>
                <td className="text-petroleum-500 px-5 py-3.5 text-xs">
                  {deliveryLabel(copy, card, locale)}
                </td>
                <td className="text-petroleum-500 px-5 py-3.5 text-xs whitespace-nowrap">
                  {expires(card)}
                </td>
                <td className="min-w-52 px-5 py-3.5">
                  <Actions card={card} copy={copy} busy={busy} {...handlers} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {cards.length === 0 ? (
        <p className="text-petroleum-400 px-5 py-16 text-center text-sm md:hidden">
          {empty}
        </p>
      ) : (
        <ul className="divide-sand-100 divide-y md:hidden">
          {cards.map((card) => (
            <MobileRowCard
              key={card.id}
              title={<span className="font-mono">{card.code ?? "—"}</span>}
              description={paymentLabel(copy, card)}
              facts={[
                {
                  label: c.payment,
                  value: <Payment card={card} copy={copy} />,
                },
                {
                  label: c.treatment,
                  value: `${card.treatmentName} · ${card.minutes} min`,
                },
                {
                  label: c.from,
                  value: `${card.senderName} (${card.senderEmail})`,
                },
                {
                  label: c.to,
                  value: `${card.recipientName} (${card.recipientEmail})`,
                },
                {
                  label: c.delivery,
                  value: deliveryLabel(copy, card, locale),
                },
                { label: c.expires, value: expires(card) },
              ]}
              action={
                <Actions card={card} copy={copy} busy={busy} {...handlers} />
              }
            >
              <div>
                <Status card={card} copy={copy} locale={locale} />
              </div>
            </MobileRowCard>
          ))}
        </ul>
      )}
    </div>
  );
}
