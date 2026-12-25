import Link from "next/link";
import { openRow } from "@/(dashboard)/dashboard/coupons/_components/coupon-table";
import { MobileRowCard } from "@/components/dashboard/mobile-row-card";
import { TableSkeleton } from "@/components/dashboard/skeletons";
import type { GiftCardView } from "@/lib/gifts/admin";
import { giftHref } from "@/lib/gifts/routes";
import { formatLongDate } from "@/utils/format";
import { fill, type GiftCopy } from "../_lib/copy";
import { Notices, StatusMark } from "./gift-marks";

const TH =
  "text-petroleum-400 px-5 py-3 text-left text-xs font-medium whitespace-nowrap";

/** The name of a row: the link a keyboard reaches and a new tab opens. */
const ROW_LINK =
  "text-petroleum-700 focus-visible:ring-petroleum-500 rounded font-mono hover:underline focus-visible:ring-2 focus-visible:outline-none";

/** The card's code, as the link to its page; an unpaid card has none yet. */
function CardLink({
  card,
  copy,
  className = "",
}: {
  card: GiftCardView;
  copy: GiftCopy;
  className?: string;
}) {
  return (
    <Link
      href={giftHref(card.id)}
      aria-label={fill(copy.openRow, { code: card.code ?? card.redsysOrder })}
      data-row-link
      className={`${ROW_LINK} ${className}`}
    >
      {card.code ?? "—"}
    </Link>
  );
}

/** The columns, in order: read by the header and by the skeleton. */
const GIFT_COLUMNS = [
  ["status", "pill"],
  ["code", "wide"],
  ["treatment", "wide"],
  ["from", "wide"],
  ["to", "wide"],
  ["expires", "text"],
] as const;

/** The list while it loads, with the table's own header. */
export function GiftTableSkeleton({ copy }: { copy: GiftCopy }) {
  return (
    <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
      <TableSkeleton
        mobile="cards"
        label={copy.loading}
        columns={GIFT_COLUMNS.map(([column, shape]) => ({
          label: copy.columns[column],
          shape,
        }))}
      />
    </div>
  );
}

/**
 * The cards: a table on a wide screen and a list of cards on a phone, in the
 * white frame of the dashboard's other lists. With no cards the table is there
 * all the same, with its columns and a line that says so. Presentational: it
 * holds no state and calls nothing; a row opens its card's page, where the card
 * is acted on. One line to a cell (the owner's, 2026-12-25): the names, the
 * minutes, the delivery and how it was paid are on the card's page. Everything somebody typed
 * is drawn as TEXT, never as markup or a link.
 */
export function GiftTable({
  cards,
  copy,
  locale,
  empty = copy.empty,
}: {
  cards: GiftCardView[];
  copy: GiftCopy;
  locale: "es" | "en";
  /** What the table says with nothing in it. */
  empty?: string;
}) {
  const c = copy.columns;
  const expires = (card: GiftCardView) =>
    card.expiresOn ? formatLongDate(card.expiresOn, locale) : "—";

  return (
    <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
      <div className="hidden overflow-x-auto md:block">
        <table className="text-petroleum-700 w-full text-left text-sm">
          <thead>
            <tr className="border-sand-100 border-b">
              {GIFT_COLUMNS.map(([column]) => (
                <th key={column} scope="col" className={TH}>
                  {c[column]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cards.length === 0 ? (
              <tr>
                <td
                  colSpan={GIFT_COLUMNS.length}
                  className="text-petroleum-400 px-5 py-16 text-center"
                >
                  {empty}
                </td>
              </tr>
            ) : null}
            {cards.map((card) => (
              <tr
                key={card.id}
                onClick={openRow}
                className="border-sand-100 hover:bg-sand-50 cursor-pointer border-b align-middle transition-colors last:border-0"
                data-gift-id={card.id}
              >
                <td className="px-5 py-3.5">
                  <StatusMark card={card} copy={copy} />
                  <Notices
                    card={card}
                    copy={copy}
                    locale={locale}
                    className="mt-1 max-w-60"
                  />
                </td>
                <th
                  scope="row"
                  className="px-5 py-3.5 text-left font-normal whitespace-nowrap"
                >
                  <CardLink card={card} copy={copy} />
                </th>
                <td className="px-5 py-3.5">{card.treatmentName}</td>
                <td className="px-5 py-3.5">{card.senderEmail}</td>
                <td className="px-5 py-3.5">{card.recipientEmail}</td>
                <td className="text-petroleum-500 px-5 py-3.5 text-xs whitespace-nowrap">
                  {expires(card)}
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
              onClick={openRow}
              title={
                <CardLink
                  card={card}
                  copy={copy}
                  className="inline-flex min-h-11 items-center"
                />
              }
              facts={[
                {
                  label: c.treatment,
                  value: card.treatmentName,
                },
                {
                  label: c.from,
                  value: card.senderEmail,
                },
                {
                  label: c.to,
                  value: card.recipientEmail,
                },
                { label: c.expires, value: expires(card) },
              ]}
            >
              {/* At the top of the card, as it is first in the table. */}
              <div className="-order-1">
                <StatusMark card={card} copy={copy} />
                <Notices
                  card={card}
                  copy={copy}
                  locale={locale}
                  className="mt-1"
                />
              </div>
            </MobileRowCard>
          ))}
        </ul>
      )}
    </div>
  );
}
