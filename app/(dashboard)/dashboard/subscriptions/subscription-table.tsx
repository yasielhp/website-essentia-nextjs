"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { formatMediumDate, type SupportedLocale } from "@/utils/format";
import { Pagination } from "@/components/dashboard/pagination";
import { TableSkeleton } from "@/components/dashboard/skeletons";
import { openRow } from "../coupons/_components/coupon-table";
import type { Subscription } from "./types";

const STATUS_STYLES: Record<string, string> = {
  active: "bg-green-100 text-green-700",
  expired: "bg-sand-100 text-petroleum-400",
  cancelled: "bg-red-50 text-red-500",
};

const PLAN_STYLES: Record<string, string> = {
  essential: "bg-sand-100 text-petroleum-500",
  premium: "bg-blue-50 text-blue-700",
  founder: "bg-purple-50 text-purple-700",
};

/** The columns, in order: read by the header and by the skeleton. */
const SUBSCRIPTION_COLUMNS = [
  ["name", "wide"],
  ["contact", "two"],
  ["plan", "pill"],
  ["status", "pill"],
  ["start", "text"],
  ["expires", "text"],
] as const;

/**
 * The list of memberships, in the two shapes it needs: cards on a phone, a
 * table on a desk. The whole row, or card, opens the membership's page
 * (`[id]`).
 */
export function SubscriptionTable({
  subscriptions,
  loading,
  page,
  totalPages,
  onPage,
  locale,
  planLabel,
  statusLabel,
}: {
  subscriptions: Subscription[];
  loading: boolean;
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
  locale: SupportedLocale;
  planLabel: (plan: string) => string;
  statusLabel: (status: string) => string;
}) {
  const t = useTranslations("dashboard");
  const href = (m: Subscription) => `/dashboard/subscriptions/${m.id}`;
  const openLabel = (m: Subscription) =>
    t("subscriptions.detail.openRow", {
      name: `${m.first_name} ${m.last_name}`.trim(),
    });

  return (
    <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
      {loading ? (
        <TableSkeleton
          rows={6}
          columns={SUBSCRIPTION_COLUMNS.map(([column, shape]) => ({
            label: t(`subscriptions.columns.${column}`),
            shape,
          }))}
        />
      ) : subscriptions.length === 0 ? (
        <div className="text-petroleum-300 py-20 text-center text-sm">
          {t("subscriptions.empty")}
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-sand-100 border-b">
                  {SUBSCRIPTION_COLUMNS.map(([column]) => (
                    <th
                      key={column}
                      className="text-petroleum-400 px-5 py-3 text-left text-xs font-medium"
                    >
                      {t(`subscriptions.columns.${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {subscriptions.map((m) => (
                  <tr
                    key={m.id}
                    onClick={openRow}
                    className="border-sand-100 hover:bg-sand-50 cursor-pointer border-b transition-colors last:border-0"
                  >
                    <td className="text-petroleum-700 px-5 py-3.5 font-medium">
                      <Link
                        href={href(m)}
                        aria-label={openLabel(m)}
                        data-row-link
                        className="hover:underline"
                      >
                        {m.first_name} {m.last_name}
                      </Link>
                    </td>
                    <td className="text-petroleum-500 px-5 py-3.5">
                      <div>{m.email ?? t("common.empty")}</div>
                      {m.phone && (
                        <div className="text-petroleum-400 text-xs">
                          {m.phone}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${PLAN_STYLES[m.plan] ?? "bg-sand-100 text-petroleum-500"}`}
                      >
                        {planLabel(m.plan)}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${STATUS_STYLES[m.status] ?? "bg-sand-100 text-petroleum-400"}`}
                      >
                        {statusLabel(m.status)}
                      </span>
                    </td>
                    <td className="text-petroleum-500 px-5 py-3.5 text-xs">
                      {formatMediumDate(m.start_date, locale)}
                    </td>
                    <td className="text-petroleum-500 px-5 py-3.5 text-xs">
                      {formatMediumDate(m.end_date, locale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="divide-sand-100 divide-y md:hidden">
            {subscriptions.map((m) => (
              <Link
                key={m.id}
                href={href(m)}
                aria-label={openLabel(m)}
                className="active:bg-sand-50 flex w-full items-center justify-between px-5 py-4"
              >
                <div className="min-w-0">
                  <p className="text-petroleum-700 truncate font-medium">
                    {m.first_name} {m.last_name}
                  </p>
                  <p className="text-petroleum-400 truncate text-xs">
                    {m.email ?? m.phone ?? t("common.empty")}
                  </p>
                </div>
                <div className="ml-4 flex shrink-0 flex-col items-end gap-1">
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${STATUS_STYLES[m.status] ?? "bg-sand-100 text-petroleum-400"}`}
                  >
                    {statusLabel(m.status)}
                  </span>
                  <span
                    className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${PLAN_STYLES[m.plan] ?? "bg-sand-100 text-petroleum-500"}`}
                  >
                    {planLabel(m.plan)}
                  </span>
                </div>
              </Link>
            ))}
          </div>

          <Pagination
            page={page}
            totalPages={totalPages}
            onPage={onPage}
            loading={loading}
          />
        </>
      )}
    </div>
  );
}
