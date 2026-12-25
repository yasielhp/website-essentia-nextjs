"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ListFilters } from "@/components/dashboard/list-filters";
import { MobileRowCard } from "@/components/dashboard/mobile-row-card";
import { Pagination } from "@/components/dashboard/pagination";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { makeFormat } from "@/lib/coupons/form-summary";
import type { CouponUse } from "@/lib/coupons/read";
import { bookingHref } from "@/lib/coupons/routes";
import {
  offeredStates,
  passesFilters,
  type UseFilters,
} from "@/lib/coupons/uses-view";
import { openRow } from "./coupon-table";
import {
  formatMediumDate,
  formatTimeOfDay,
  type SupportedLocale,
} from "@/utils/format";

/**
 * What the uses panel is told: the uses (newest first), or that they could not
 * be read (`tooLarge`: a table outgrew one read, and trying again will not
 * help).
 */
export type UsesLoad =
  | {
      status: "ready";
      uses: CouponUse[];
      truncated: boolean;
    }
  | { status: "failed"; tooLarge?: boolean };

const TH =
  "text-petroleum-400 px-4 py-3 text-left text-xs font-medium whitespace-nowrap";

/** Rows on a page, as in the recipients of a campaign. */
const PAGE_SIZE = 8;

/**
 * The booking's own status in words: the ones this panel names itself
 * (`completed`, `paid`, which the dashboard's own list has no word for), then
 * the dashboard's; one that has neither is shown as it is.
 */
function useStatusText() {
  const tStatus = useTranslations("dashboard.bookings.status");
  const tNamed = useTranslations("dashboard.coupons.uses.statuses");
  return (status: string | null) => {
    if (status === null) return tStatus("unknown");
    if (tNamed.has(status)) return tNamed(status);
    return tStatus.has(status) ? tStatus(status) : status;
  };
}

/** Who used it: the link a keyboard reaches, and the one a click on the row follows. */
function BookingLink({ use }: { use: CouponUse }) {
  const t = useTranslations("dashboard.coupons.uses");
  return (
    <Link
      href={bookingHref(use.bookingId)}
      aria-label={t("openRow", { email: use.email })}
      data-row-link
      className="focus-visible:ring-petroleum-500 rounded break-all hover:underline focus-visible:ring-2 focus-visible:outline-none"
    >
      {use.email}
    </Link>
  );
}

/** The date and the hour a use was made, in the Canaries. */
function when(iso: string, locale: SupportedLocale) {
  return `${formatMediumDate(iso, locale)} · ${formatTimeOfDay(iso, locale)}`;
}

/**
 * The uses of one coupon: a row per use, which opens its booking, with an "nobody has used it yet" row
 * when there is none (the headers are always there). On a phone, where a table
 * does not fit, each use is a card. A use counts while its booking is not
 * cancelled (the same rule that limits the coupon), so a cancelled booking's
 * row is dimmed and says it does not count. Money is in cents on the way in and
 * formatted here once. When the list is cut at its limit (`truncated`) the
 * panel says the rows are only the latest. «Filtros» narrows all of them, not
 * only the page on screen.
 */
export function CouponUses({ load }: { load: UsesLoad }) {
  const t = useTranslations("dashboard.coupons.uses");
  const locale = useDashboardLocale();
  const money = makeFormat(locale).money;
  const statusText = useStatusText();
  const [filters, setFilters] = useState<UseFilters>({});
  const [page, setPage] = useState(0);

  if (load.status === "failed") {
    return (
      <section className="flex flex-col gap-3 rounded-2xl bg-white p-6">
        <h2 className="font-display text-petroleum-700 text-xl">
          {t("title")}
        </h2>
        <p role="alert" className="text-petroleum-400 text-sm">
          {t(load.tooLarge ? "tooLarge" : "loadFailed")}
        </p>
      </section>
    );
  }

  const { uses, truncated } = load;
  const found = uses.filter((use) => passesFilters(use, filters));
  const totalPages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
  const rows = found.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const nobody = t(uses.length === 0 ? "empty" : "noMatch");

  return (
    <section className="flex flex-col gap-5 rounded-2xl bg-white p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-petroleum-700 text-xl">
          {t("title")}
        </h2>
        <ListFilters
          filters={[
            { key: "query", label: t("columns.client") },
            {
              key: "status",
              label: t("columns.status"),
              options: offeredStates(uses).map((value) => ({
                value,
                label:
                  value === "cancelled" ? t("notCounted") : statusText(value),
              })),
            },
          ]}
          applied={filters}
          onApply={(next) => {
            setFilters({ ...next, query: next.query?.trim() });
            setPage(0);
          }}
        />
      </div>

      {truncated && (
        <p
          role="status"
          className="rounded-xl bg-yellow-50 px-4 py-3 text-xs text-yellow-800"
        >
          {t("truncated", { count: uses.length })}
        </p>
      )}

      <div className="border-sand-200 overflow-hidden rounded-xl border">
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("title")}</caption>
            <thead>
              <tr className="border-sand-100 border-b">
                {(
                  ["date", "client", "discount", "final", "status"] as const
                ).map((column) => (
                  <th key={column} scope="col" className={TH}>
                    {t(`columns.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="text-petroleum-400 px-4 py-8 text-center text-sm"
                  >
                    {nobody}
                  </td>
                </tr>
              ) : (
                rows.map((use) => (
                  <tr
                    key={use.id}
                    onClick={openRow}
                    className={`border-sand-100 hover:bg-sand-50 cursor-pointer border-b transition-colors last:border-0 ${
                      use.live ? "" : "opacity-60"
                    }`}
                  >
                    <td className="text-petroleum-500 px-4 py-3 text-xs whitespace-nowrap">
                      {when(use.createdAt, locale)}
                    </td>
                    <td className="text-petroleum-700 px-4 py-3 break-all">
                      <BookingLink use={use} />
                    </td>
                    <td className="text-petroleum-700 px-4 py-3 whitespace-nowrap tabular-nums">
                      {money(use.discountCents)}
                    </td>
                    <td className="text-petroleum-700 px-4 py-3 whitespace-nowrap tabular-nums">
                      {money(use.finalCents)}
                    </td>
                    <td className="text-petroleum-500 px-4 py-3">
                      {/* A cancelled booking says only that it no longer
                          counts as a use: not "Cancelled" and then the same
                          thing again. */}
                      {use.live
                        ? statusText(use.bookingStatus)
                        : t("notCounted")}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {rows.length === 0 ? (
          <p className="text-petroleum-400 px-4 py-6 text-center text-sm md:hidden">
            {nobody}
          </p>
        ) : (
          <ul className="divide-sand-100 divide-y md:hidden">
            {rows.map((use) => (
              <MobileRowCard
                key={use.id}
                onClick={openRow}
                title={<BookingLink use={use} />}
                description={when(use.createdAt, locale)}
                facts={[
                  {
                    label: t("columns.discount"),
                    value: money(use.discountCents),
                  },
                  { label: t("columns.final"), value: money(use.finalCents) },
                  {
                    label: t("columns.status"),
                    value: use.live
                      ? statusText(use.bookingStatus)
                      : t("notCounted"),
                  },
                ]}
              />
            ))}
          </ul>
        )}

        {totalPages > 1 && (
          <Pagination page={page} totalPages={totalPages} onPage={setPage} />
        )}
      </div>
    </section>
  );
}
