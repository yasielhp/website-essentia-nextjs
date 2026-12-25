"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { TxType, UnifiedRow } from "./types";

export const TYPE_BADGE: Record<TxType, { cls: string }> = {
  booking: { cls: "bg-blue-100 text-blue-700" },
  membership: { cls: "bg-purple-50 text-purple-700" },
  race: { cls: "bg-green-50 text-green-700" },
  education: { cls: "bg-yellow-50 text-yellow-700" },
  bonus: { cls: "bg-teal-50 text-teal-700" },
  gift: { cls: "bg-pink-50 text-pink-700" },
  giftExtra: { cls: "bg-pink-50 text-pink-700" },
  giftUse: { cls: "bg-pink-50 text-pink-700" },
};

export const SOURCE_BADGE: Record<string, { cls: string }> = {
  admin: { cls: "bg-petroleum-100 text-petroleum-700" },
  staff: { cls: "bg-blue-100 text-blue-700" },
  partner: { cls: "bg-yellow-100 text-yellow-700" },
  client: { cls: "bg-green-50 text-green-700" },
  anonymous: { cls: "bg-sand-100 text-petroleum-500" },
};

const STATUS_CLS: Record<string, string> = {
  completed: "bg-green-50 text-green-700",
  paid: "bg-green-50 text-green-700",
  confirmed: "bg-green-50 text-green-700",
  active: "bg-green-50 text-green-700",
  pending: "bg-yellow-50 text-yellow-700",
  deposit_paid: "bg-amber-50 text-amber-700",
  failed: "bg-red-50 text-red-600",
  cancelled: "bg-red-50 text-red-600",
  expired: "bg-red-50 text-red-600",
  refunded: "bg-yellow-50 text-yellow-700",
};

export function StatusBadge({ status }: { status: string | null }) {
  const t = useTranslations("dashboard.transactions");
  const s = status ?? "unknown";
  const cls = STATUS_CLS[s] ?? "bg-sand-100 text-petroleum-500";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${cls}`}
    >
      {t.has(`status.${s}`) ? t(`status.${s}`) : s}
    </span>
  );
}

/**
 * The three formatters this table needs, built once per locale.
 *
 * An `Intl` constructor loads a locale-data table; a page of ten payments draws
 * a date, a time and an amount each, so building them per cell meant thirty
 * such loads a render for an answer that never changes. `useMemo` in the one
 * component that formats keeps the constructors out of the drawing.
 */
export type Formatters = {
  date: Intl.DateTimeFormat;
  time: Intl.DateTimeFormat;
  amount: Intl.NumberFormat;
};

export function buildFormatters(locale: string): Formatters {
  return {
    date: new Intl.DateTimeFormat(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
    }),
    time: new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
    }),
    amount: new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "EUR",
    }),
  };
}

export function formatDate(value: string | null, fmt: Formatters): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return fmt.date.format(d);
}

export function formatTime(value: string | null, fmt: Formatters): string {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return fmt.time.format(d);
}

export function formatAmount(
  value: number | null,
  fmt: Formatters,
  listValue?: number | null,
): string {
  if (value === null || Number.isNaN(value)) return "—";
  // A deposit shows what came in against what the booking is worth.
  if (listValue != null && listValue !== value) {
    return `${fmt.amount.format(value)} / ${fmt.amount.format(listValue)}`;
  }
  return fmt.amount.format(value);
}

/** How a line was paid, in words: the coupon beside the way, or null. */
export function usePaidWithLabel(): (row: UnifiedRow) => string | null {
  const t = useTranslations("dashboard.transactions.paidWith");
  return (row) =>
    [
      row.coupon ? t("coupon", { code: row.coupon.code }) : null,
      row.paidWith ? t(row.paidWith) : null,
    ]
      .filter(Boolean)
      .join(" · ") || null;
}

/**
 * One page of payments: cards on a phone, a table on a desk.
 *
 * Bookings, memberships, race entries and course places all end up in the same
 * `UnifiedRow`, and drawing them took two hundred and twenty-five lines inside
 * the page that gathers the four sources. The badges and the three formatters
 * belong with the drawing, so they moved too.
 */
export function TransactionList({
  rows,
  loading,
  locale,
  onOpen,
}: {
  rows: UnifiedRow[];
  loading: boolean;
  locale: string;
  /** Opens the row's sheet: a click anywhere on it, or its title's button. */
  onOpen?: (row: UnifiedRow) => void;
}) {
  const t = useTranslations("dashboard");
  const fmt = useMemo(() => buildFormatters(locale), [locale]);
  const paidWith = usePaidWithLabel();
  // A bonus sale has no name: its title is derived from its sessions.
  const rowTitle = (row: UnifiedRow) =>
    row.bonusSessions !== undefined
      ? t("bonuses.label", { sessions: row.bonusSessions })
      : row.title;

  return (
    <>
      {/* ── Mobile cards ── */}
      <div className="sm:hidden">
        {loading ? (
          <div className="divide-sand-200 border-sand-200 divide-y overflow-hidden rounded-2xl border bg-white">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="flex flex-col gap-2 px-4 py-4">
                <div className="flex items-center gap-2">
                  <div className="bg-sand-100 h-4 w-20 animate-pulse rounded-full" />
                  <div className="bg-sand-100 h-4 w-16 animate-pulse rounded-full" />
                </div>
                <div className="bg-sand-100 h-4 w-40 animate-pulse rounded" />
                <div className="bg-sand-100 h-3 w-28 animate-pulse rounded" />
              </div>
            ))}
          </div>
        ) : rows.length === 0 ? (
          <p className="text-petroleum-400 py-12 text-center text-sm">
            {t("transactions.empty")}
          </p>
        ) : (
          <div className="divide-sand-200 border-sand-200 divide-y overflow-hidden rounded-2xl border bg-white">
            {rows.map((row) => {
              const tb = TYPE_BADGE[row.type];
              return (
                <button
                  key={`${row.type}-${row.id}`}
                  type="button"
                  onClick={() => onOpen?.(row)}
                  aria-label={t("transactions.detail.openRow", {
                    title: rowTitle(row),
                    client: row.client,
                  })}
                  className="hover:bg-sand-50 focus-visible:ring-petroleum-500 block w-full px-4 py-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tb.cls}`}
                    >
                      {t(`transactions.types.${row.type}`)}
                    </span>
                    <StatusBadge status={row.status} />
                  </div>
                  <p className="text-petroleum-700 mt-1.5 leading-snug font-medium">
                    {rowTitle(row)}
                  </p>
                  {row.subtitle && (
                    <p className="text-petroleum-400 mt-0.5 text-xs">
                      {row.subtitle}
                    </p>
                  )}
                  <p className="text-petroleum-500 mt-0.5 text-sm">
                    {row.client}
                  </p>
                  {row.clientEmail && (
                    <p className="text-petroleum-400 text-xs">
                      {row.clientEmail}
                    </p>
                  )}
                  {row.reservedBy &&
                    (() => {
                      const src =
                        SOURCE_BADGE[row.reservedBy] ??
                        SOURCE_BADGE["anonymous"];
                      return (
                        <span
                          className={`mt-1 inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${src.cls}`}
                        >
                          {t(`transactions.sources.${row.reservedBy}`)}
                        </span>
                      );
                    })()}
                  <div className="mt-1.5 flex items-center gap-3">
                    {row.created_at && (
                      <span className="text-petroleum-300 text-xs">
                        {formatDate(row.created_at, fmt)}
                        {formatTime(row.created_at, fmt)
                          ? ` · ${formatTime(row.created_at, fmt)}`
                          : ""}
                      </span>
                    )}
                    {row.amount !== null && (
                      <span className="text-petroleum-700 text-xs font-medium">
                        {formatAmount(row.amount, fmt, row.listAmount)}
                      </span>
                    )}
                    {paidWith(row) && (
                      <span className="text-petroleum-400 text-xs">
                        {paidWith(row)}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Desktop table ── */}
      <div className="hidden sm:block">
        <div className="border-sand-200 rounded-2xl border bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-sand-200 border-b text-left">
                  <th className="text-petroleum-400 px-5 py-3.5 text-xs font-medium">
                    {t("transactions.columns.created")}
                  </th>
                  <th className="text-petroleum-400 px-5 py-3.5 text-xs font-medium">
                    {t("transactions.columns.status")}
                  </th>
                  <th className="text-petroleum-400 px-5 py-3.5 text-xs font-medium">
                    {t("transactions.columns.service")}
                  </th>
                  <th className="text-petroleum-400 px-5 py-3.5 text-xs font-medium">
                    {t("transactions.columns.client")}
                  </th>
                  <th className="text-petroleum-400 px-5 py-3.5 text-xs font-medium">
                    {t("transactions.columns.reservedBy")}
                  </th>
                  <th className="text-petroleum-400 px-5 py-3.5 text-right text-xs font-medium">
                    {t("transactions.columns.amount")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  Array.from({ length: 8 }).map((_, i) => (
                    <tr key={i} className="border-sand-50 border-b">
                      {/* Created */}
                      <td className="px-5 py-4">
                        <div className="bg-sand-100 h-4 w-20 animate-pulse rounded" />
                        <div className="bg-sand-100 mt-1.5 h-3 w-12 animate-pulse rounded" />
                      </td>
                      {/* Status */}
                      <td className="px-5 py-4">
                        <div className="bg-sand-100 h-5 w-20 animate-pulse rounded-full" />
                      </td>
                      {/* Service */}
                      <td className="px-5 py-4">
                        <div className="bg-sand-100 h-4 w-40 animate-pulse rounded" />
                        <div className="bg-sand-100 mt-1.5 h-3 w-24 animate-pulse rounded" />
                      </td>
                      {/* Client */}
                      <td className="px-5 py-4">
                        <div className="bg-sand-100 h-4 w-32 animate-pulse rounded" />
                        <div className="bg-sand-100 mt-1.5 h-3 w-40 animate-pulse rounded" />
                      </td>
                      {/* Reserved by */}
                      <td className="px-5 py-4">
                        <div className="bg-sand-100 h-5 w-16 animate-pulse rounded-full" />
                      </td>
                      {/* Amount (right-aligned) */}
                      <td className="px-5 py-4 text-right">
                        <div className="bg-sand-100 ml-auto h-4 w-16 animate-pulse rounded" />
                      </td>
                    </tr>
                  ))
                ) : rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="text-petroleum-400 px-6 py-12 text-center"
                    >
                      {t("transactions.empty")}
                    </td>
                  </tr>
                ) : (
                  rows.map((row) => {
                    const tb = TYPE_BADGE[row.type];
                    return (
                      <tr
                        key={`${row.type}-${row.id}`}
                        onClick={() => onOpen?.(row)}
                        className="border-sand-50 hover:bg-sand-50 cursor-pointer border-b transition-colors"
                      >
                        <td className="px-5 py-4">
                          <p className="text-petroleum-500">
                            {formatDate(row.created_at, fmt)}
                          </p>
                          <p className="text-petroleum-400 text-xs">
                            {formatTime(row.created_at, fmt)}
                          </p>
                        </td>
                        <td className="px-5 py-4">
                          <StatusBadge status={row.status} />
                        </td>
                        <td className="px-5 py-4">
                          {/* The row's keyboard way in: a click anywhere on
                              the row does the same. */}
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpen?.(row);
                            }}
                            aria-label={t("transactions.detail.openRow", {
                              title: rowTitle(row),
                              client: row.client,
                            })}
                            className="text-petroleum-700 focus-visible:ring-petroleum-500 rounded text-left leading-snug font-medium hover:underline focus-visible:ring-2 focus-visible:outline-none"
                          >
                            {rowTitle(row)}
                          </button>
                          <div className="mt-1 flex items-center gap-1.5">
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${tb.cls}`}
                            >
                              {t(`transactions.types.${row.type}`)}
                            </span>
                            {row.subtitle && (
                              <span className="text-petroleum-400 text-xs">
                                · {row.subtitle}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-4">
                          <p className="text-petroleum-500">{row.client}</p>
                          {row.clientEmail && (
                            <p className="text-petroleum-400 mt-0.5 text-xs">
                              {row.clientEmail}
                            </p>
                          )}
                        </td>
                        <td className="px-5 py-4">
                          {(() => {
                            const src =
                              SOURCE_BADGE[row.reservedBy ?? "anonymous"] ??
                              SOURCE_BADGE["anonymous"];
                            return row.reservedBy !== null ? (
                              <span
                                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${src.cls}`}
                              >
                                {t(`transactions.sources.${row.reservedBy}`)}
                              </span>
                            ) : (
                              <span className="text-petroleum-300">—</span>
                            );
                          })()}
                        </td>
                        <td className="text-petroleum-700 px-5 py-4 text-right font-medium">
                          {formatAmount(row.amount, fmt, row.listAmount)}
                          {paidWith(row) && (
                            <span className="text-petroleum-400 block text-xs font-normal">
                              {paidWith(row)}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
