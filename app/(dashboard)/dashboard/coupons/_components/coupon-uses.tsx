"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { MobileRowCard } from "@/components/dashboard/mobile-row-card";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { makeFormat } from "@/lib/coupons/form-summary";
import type { CouponUse, CouponUsesTotals } from "@/lib/coupons/read";
import { bookingHref } from "@/lib/coupons/routes";
import {
  formatMediumDate,
  formatTimeOfDay,
  type SupportedLocale,
} from "@/utils/format";

/**
 * What the uses panel is told: the uses (newest first) with the totals the
 * server added up over ALL the live uses, or that they could not be read
 * (`tooLarge`: a table outgrew one read, and trying again will not help).
 */
export type UsesLoad =
  | {
      status: "ready";
      uses: CouponUse[];
      truncated: boolean;
      totals: CouponUsesTotals;
    }
  | { status: "failed"; tooLarge?: boolean };

const TH =
  "text-petroleum-400 px-4 py-3 text-left text-xs font-medium whitespace-nowrap";
const FOOT = "px-4 py-3 text-left align-top font-normal";
const FOOT_LABEL = "text-petroleum-400 block text-xs";
const FOOT_VALUE = "font-display text-petroleum-700 text-xl tabular-nums";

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

/** The date and the hour a use was made, in the Canaries. */
function when(iso: string, locale: SupportedLocale) {
  return `${formatMediumDate(iso, locale)} · ${formatTimeOfDay(iso, locale)}`;
}

/**
 * The uses of one coupon, as ONE TABLE: a row per use, an "nobody has used it
 * yet" row when there is none (the headers are always there, so the panel
 * reads as a table before the first use too), and the totals as its foot. On a
 * phone, where a table does not fit, the totals are three tiles above and each
 * use is a card. A use counts
 * while its booking is not cancelled (the same rule that limits the coupon), so
 * a cancelled booking's row is dimmed and says it does not count, and the
 * totals leave it out. Money is in cents on the way in and formatted here once.
 *
 * The totals are the server's, over EVERY live use. When the list is cut at
 * its limit (`truncated`) the panel says the rows are only the latest, so the
 * two are never read as the same count.
 */
export function CouponUses({ load }: { load: UsesLoad }) {
  const t = useTranslations("dashboard.coupons.uses");
  const locale = useDashboardLocale();
  const money = makeFormat(locale).money;
  const statusText = useStatusText();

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

  // The totals are the server's, over every live use: the list below is cut
  // at its limit and must not be what they add up.
  const { uses, truncated, totals } = load;

  return (
    <section className="flex flex-col gap-5 rounded-2xl bg-white p-6">
      <div>
        <h2 className="font-display text-petroleum-700 text-xl">
          {t("title")}
        </h2>
        <p className="text-petroleum-400 mt-1 text-sm">{t("description")}</p>
      </div>

      <dl className="grid gap-3 sm:grid-cols-3 md:hidden">
        {(
          [
            ["live", String(totals.uses)],
            ["discount", money(totals.discountCents)],
            ["income", money(totals.paidCents)],
          ] as const
        ).map(([key, value]) => (
          <div
            key={key}
            className="bg-sand-50 flex flex-col gap-1 rounded-xl px-4 py-3"
          >
            <dt className="text-petroleum-400 text-xs">{t(`totals.${key}`)}</dt>
            <dd className="font-display text-petroleum-700 text-2xl tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>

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
                <th scope="col" className={TH}>
                  <span className="sr-only">{t("columns.booking")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {uses.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="text-petroleum-400 px-4 py-8 text-center text-sm"
                  >
                    {t("empty")}
                  </td>
                </tr>
              ) : (
                uses.map((use) => (
                  <tr
                    key={use.id}
                    className={`border-sand-100 border-b last:border-0 ${
                      use.live ? "" : "opacity-60"
                    }`}
                  >
                    <td className="text-petroleum-500 px-4 py-3 text-xs whitespace-nowrap">
                      {when(use.createdAt, locale)}
                    </td>
                    <td className="text-petroleum-700 px-4 py-3 break-all">
                      {use.email}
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
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={bookingHref(use.bookingId)}
                        className="text-petroleum-700 text-xs font-medium underline underline-offset-2"
                      >
                        {t("openBooking")}
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {/* The totals are the server's, over every live use, and sit under
                the columns they are about; each says what it is, since the
                money of "paid" is not the sum of the final prices. */}
            <tfoot>
              <tr className="bg-sand-50 border-sand-100 border-t">
                <th scope="row" colSpan={2} className={FOOT}>
                  <span className={FOOT_LABEL}>{t("totals.live")}</span>
                  <span className={FOOT_VALUE}>{totals.uses}</span>
                </th>
                <td className={FOOT}>
                  <span className={FOOT_LABEL}>{t("totals.discount")}</span>
                  <span className={FOOT_VALUE}>
                    {money(totals.discountCents)}
                  </span>
                </td>
                <td colSpan={3} className={FOOT}>
                  <span className={FOOT_LABEL}>{t("totals.income")}</span>
                  <span className={FOOT_VALUE}>{money(totals.paidCents)}</span>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {uses.length === 0 ? (
          <p className="text-petroleum-400 px-4 py-6 text-center text-sm md:hidden">
            {t("empty")}
          </p>
        ) : (
          <ul className="divide-sand-100 divide-y md:hidden">
            {uses.map((use) => (
              <MobileRowCard
                key={use.id}
                title={<span className="break-all">{use.email}</span>}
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
                action={
                  <Link
                    href={bookingHref(use.bookingId)}
                    className="text-petroleum-700 text-xs font-medium underline underline-offset-2"
                  >
                    {t("openBooking")}
                  </Link>
                }
              />
            ))}
          </ul>
        )}
      </div>

      <p className="text-petroleum-400 text-xs">{t("incomeHelp")}</p>
    </section>
  );
}
