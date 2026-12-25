import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { GiftCardDetail } from "@/lib/gifts/admin";
import { formatLongDate, formatPrice } from "@/utils/format";
import { CompletedRow } from "../../bookings/new/completed-row";
import type { GiftCopy } from "../_lib/copy";
import {
  canCancel,
  canEdit,
  canRedeem,
  canResend,
  canRestore,
  deliveryLabel,
  paymentLabel,
  statusLabel,
} from "../_lib/view";
import { Notices } from "./gift-marks";

/**
 * What a gift card's page is made of, drawn as a coupon's and a booking's: the
 * code with its buttons, a strip of what never changes, and a line for each
 * thing that can, with «Cambiar» at its end (the owner's, 2026-12-25: no
 * «Editar» button). Presentational: the page holds the state.
 */
import { transactionHref } from "@/lib/payments/transaction-link";

type Locale = "es" | "en";
type Words = { card: GiftCardDetail; copy: GiftCopy; locale: Locale };

/** The button that asks first: the focus goes back to it. */
export const CANCEL_BUTTON = "gift-cancel";

/** The lines of the page, in their order. */
export const GIFT_ROWS = [
  "status",
  "treatment",
  "to",
  "from",
  "message",
  "delivery",
] as const;
export type GiftRow = (typeof GIFT_ROWS)[number];

const day = (value: string | null, locale: Locale) =>
  value ? formatLongDate(value.slice(0, 10), locale) : "—";

export function GiftHeader({
  card,
  copy,
  busy,
  onResend,
  onCancel,
  transaction = false,
}: Omit<Words, "locale"> & {
  /** Links to its line in the ledger: administrators, for a card paid for. */
  transaction?: boolean;
  busy: boolean;
  onResend: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
      <h1 className="font-display text-petroleum-700 min-w-0 text-2xl break-words">
        {card.code ?? card.redsysOrder}
      </h1>
      <div className="flex shrink-0 items-center gap-3">
        {transaction && card.paidAt && (
          <Button
            variant="outline"
            size="md"
            href={transactionHref(card.id, "gift")}
          >
            {copy.detail.transaction}
          </Button>
        )}
        {canResend(card) && (
          <Button
            variant="outline"
            size="md"
            disabled={busy}
            onClick={onResend}
          >
            {copy.resend.action}
          </Button>
        )}
        {canCancel(card) && (
          <Button
            id={CANCEL_BUTTON}
            variant="outline-danger"
            size="md"
            disabled={busy}
            onClick={onCancel}
          >
            {copy.cancel.action}
          </Button>
        )}
        {card.redeemedBookingId && (
          <Button
            variant="outline"
            size="md"
            href={`/dashboard/bookings/${card.redeemedBookingId}`}
          >
            {copy.detail.booking}
          </Button>
        )}
      </div>
    </div>
  );
}

/** What was sold, which never changes, and whatever about it needs a person. */
export function GiftStrip({ card, copy, locale }: Words) {
  const cells: [string, string][] = [
    [
      copy.detail.price,
      [card.priceCents, ...card.extras.map(({ cents }) => cents)]
        .map((cents) => formatPrice(cents / 100, locale))
        .join(" + "),
    ],
    [copy.columns.payment, paymentLabel(copy, card)],
    [copy.detail.created, day(card.createdAt, locale)],
    [copy.columns.expires, day(card.expiresOn, locale)],
  ];
  return (
    <div className="border-sand-200 mb-6 rounded-2xl border bg-white">
      <dl className="grid sm:grid-cols-4">
        {cells.map(([label, value]) => (
          <div
            key={label}
            className="border-sand-200 flex min-w-0 flex-col gap-1.5 px-5 py-4 not-first:border-t sm:not-first:border-t-0 sm:not-first:border-l"
          >
            <dt className="text-petroleum-400 text-xs">{label}</dt>
            <dd className="text-petroleum-700 text-sm break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <Notices
        card={card}
        copy={copy}
        locale={locale}
        className="border-sand-200 border-t px-5 py-3"
      />
    </div>
  );
}

/** Whether a line can be changed; one that cannot has no «Cambiar». */
export function canChange(card: GiftCardDetail, row: GiftRow): boolean {
  if (row === "status") return canRedeem(card) || canRestore(card);
  if (row === "delivery") return canEdit(card) && card.deliverOnEditable;
  return canEdit(card);
}

export function GiftRows({
  card,
  copy,
  locale,
  open,
  panel,
  onOpen,
}: Words & {
  /** The line being changed, drawn as `panel` in its place. */
  open: GiftRow | null;
  panel: ReactNode;
  onOpen: (row: GiftRow) => void;
}) {
  const said: Record<GiftRow, [label: string, value: string]> = {
    status: [
      copy.columns.status,
      [
        statusLabel(copy, card.status),
        card.status === "redeemed" && card.redeemedAt
          ? day(card.redeemedAt, locale)
          : null,
      ]
        .filter(Boolean)
        .join(" · "),
    ],
    treatment: [
      copy.columns.treatment,
      `${card.treatmentName} · ${card.minutes} min`,
    ],
    to: [copy.columns.to, `${card.recipientName} · ${card.recipientEmail}`],
    from: [copy.columns.from, `${card.senderName} · ${card.senderEmail}`],
    message: [copy.detail.dedication, card.message ?? "—"],
    delivery: [copy.columns.delivery, deliveryLabel(copy, card, locale)],
  };
  return (
    <div className="space-y-3">
      {GIFT_ROWS.map((row) =>
        row === open ? (
          <div key={row}>{panel}</div>
        ) : (
          <CompletedRow
            key={row}
            label={said[row][0]}
            value={said[row][1]}
            onEdit={canChange(card, row) ? () => onOpen(row) : undefined}
          />
        ),
      )}
    </div>
  );
}
