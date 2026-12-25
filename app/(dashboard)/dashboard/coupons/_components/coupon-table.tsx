"use client";

import { useState, type MouseEvent } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { IconPlus } from "@/components/ui/icons";
import { MobileRowCard } from "@/components/dashboard/mobile-row-card";
import { TableSkeleton } from "@/components/dashboard/skeletons";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { makeFormat } from "@/lib/coupons/form-summary";
import {
  discountLabel,
  scopeLabel,
  usesLabel,
  validityLabel,
  validityState,
} from "@/lib/coupons/list-view";
import { couponHref, newCouponHref } from "@/lib/coupons/routes";
import type { CouponView } from "@/lib/coupons/read";
import type { SupportedLocale } from "@/utils/format";

const PILL =
  "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium";

const TH =
  "text-petroleum-400 px-5 py-3 text-left text-xs font-medium whitespace-nowrap";

/** The name of a row: the link a keyboard reaches and a new tab opens. */
const ROW_LINK =
  "text-petroleum-700 focus-visible:ring-petroleum-500 rounded font-mono font-medium tracking-wide hover:underline focus-visible:ring-2 focus-visible:outline-none";

/**
 * A click anywhere on a row opens its page through its own link, so the
 * navigation is the link's and nothing is done twice when the link itself was
 * clicked. With Cmd, Ctrl or Shift it opens in a new tab, as a link does.
 */
export function openRow(event: MouseEvent<HTMLElement>) {
  if ((event.target as HTMLElement).closest("a, button")) {
    return;
  }
  const link =
    event.currentTarget.querySelector<HTMLAnchorElement>("a[data-row-link]");
  if (!link) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey) {
    window.open(link.href, "_blank", "noopener");
    return;
  }
  link.click();
}

/**
 * The words of one row, written once for the table and the cards: the
 * discount, what it applies to, who may use it, the uses and the dates.
 */
function useRowWords(
  locale: SupportedLocale,
  segmentNames: Record<string, string>,
  now: Date,
) {
  const t = useTranslations("dashboard.coupons");
  const format = makeFormat(locale);

  return {
    t,
    discount: (coupon: CouponView) => {
      const label = discountLabel(coupon);
      return label.kind === "percent"
        ? t("list.percent", { value: label.value })
        : format.money(label.cents);
    },
    scope: (coupon: CouponView) => {
      const label = scopeLabel(coupon);
      if (label.kind === "everything") return t("list.scopeEverything");
      return [
        label.services > 0
          ? t("list.scopeServices", { count: label.services })
          : null,
        label.tiers > 0 ? t("list.scopeTiers", { count: label.tiers }) : null,
      ]
        .filter(Boolean)
        .join(" · ");
    },
    who: (coupon: CouponView) => {
      // A saved segment is said by its NAME when the list could read it.
      if (coupon.eligibility?.kind === "segment") {
        const name = segmentNames[coupon.eligibility.segmentId];
        if (name) return t("list.whoSegment", { name });
      }
      return t(`eligibility.${coupon.eligibilityKey}`);
    },
    /** Its dates say it works no more. */
    expired: (coupon: CouponView) => validityState(coupon, now) === "expired",
    uses: (coupon: CouponView) => {
      const label = usesLabel(coupon);
      return label.limit === null
        ? t("list.usesUnlimited", { used: label.used })
        : t("list.usesOf", { used: label.used, limit: label.limit });
    },
    /** A coupon with a limit and nothing left of it. */
    exhausted: (coupon: CouponView) => usesLabel(coupon).left === 0,
    validity: (coupon: CouponView) => {
      const { from, to } = validityLabel(coupon);
      const day = (d: string) => format.day(d);
      if (from && to)
        return t("list.validBetween", { from: day(from), to: day(to) });
      if (from) return t("list.validFrom", { from: day(from) });
      if (to) return t("list.validUntil", { to: day(to) });
      return t("list.validNone");
    },
  };
}

/**
 * "Expired" under the dates of a coupon whose end has passed: seen in the list
 * without opening it, as "Used up" is. One that starts later says nothing (the
 * owner's decision, 2026-12-25): its dates do, and «Filtros» finds it.
 */
function DateChip({ expired }: { expired: boolean }) {
  const t = useTranslations("dashboard.coupons.list");
  if (!expired) return null;
  return (
    <span className="mt-1 block">
      <span
        className={`${PILL} bg-yellow-100 whitespace-nowrap text-yellow-800`}
      >
        {t("expired")}
      </span>
    </span>
  );
}

/** The chips a row may carry: a segment that no longer exists, conditions nobody can read. */
function Chips({ coupon }: { coupon: CouponView }) {
  const tChips = useTranslations("dashboard.coupons.chips");
  if (!coupon.segmentMissing && coupon.eligibilityKey !== "unreadable") {
    return null;
  }
  return (
    <span className="mt-1 flex flex-wrap gap-1.5">
      {coupon.segmentMissing && (
        <span role="status" className={`${PILL} bg-red-100 text-red-700`}>
          {tChips("segmentMissing")}
        </span>
      )}
      {coupon.eligibilityKey === "unreadable" && (
        <span role="status" className={`${PILL} bg-red-100 text-red-700`}>
          {tChips("unreadable")}
        </span>
      )}
    </span>
  );
}

/** Whether it is on, and nothing to press: the switch is inside the coupon. */
function StatePill({ active }: { active: boolean }) {
  const t = useTranslations("dashboard.coupons.filters");
  return (
    <span
      className={`${PILL} ${
        active
          ? "bg-green-100 text-green-800"
          : "bg-sand-100 text-petroleum-500"
      }`}
    >
      {active ? t("on") : t("off")}
    </span>
  );
}

/** The columns, in order: read by the header and by the skeleton. */
const COUPON_COLUMNS = [
  ["state", "pill"],
  ["code", "wide"],
  ["name", "wide"],
  ["discount", "text"],
  ["appliesTo", "text"],
  ["who", "text"],
  ["uses", "text"],
  ["validity", "text"],
] as const;

/** The list while it loads, with the table's own header. */
export function CouponTableSkeleton() {
  const t = useTranslations("dashboard.coupons");
  return (
    <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
      <TableSkeleton
        mobile="cards"
        columns={COUPON_COLUMNS.map(([column, shape]) => ({
          label: t(`table.${column}`),
          shape,
        }))}
      />
    </div>
  );
}

/** The empty list: no coupon yet, and the way to make the first. */
export function EmptyCoupons() {
  const tEmpty = useTranslations("dashboard.coupons.empty");
  return (
    <div className="flex flex-col items-center gap-4 px-6 py-20 text-center">
      <div>
        <p className="text-petroleum-700 text-base font-medium">
          {tEmpty("title")}
        </p>
        <p className="text-petroleum-400 mt-1 text-sm">{tEmpty("body")}</p>
      </div>
      <Button href={newCouponHref()} className="gap-2">
        <IconPlus />
        {tEmpty("action")}
      </Button>
    </div>
  );
}

/**
 * One row per coupon: whether it is on, its code, name, discount, what it applies to,
 * who may use it, its uses ("12 of 50", or just "12" with no limit) and its
 * dates. A table on a wide screen and a list of cards on a phone, as the
 * other lists of the dashboard do; both are drawn from the same words.
 */
export function CouponTable({
  coupons,
  segmentNames = {},
}: {
  coupons: CouponView[];
  /** The names of the saved segments by id, to say a segment coupon's "who" by name. */
  segmentNames?: Record<string, string>;
}) {
  const locale = useDashboardLocale();
  // One clock for the whole list, so every row is judged at the same moment.
  const [now] = useState(() => new Date());
  const w = useRowWords(locale, segmentNames, now);
  const { t } = w;

  return (
    <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
      {/* Desktop table */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-sand-100 border-b">
              {COUPON_COLUMNS.map(([column]) => (
                <th key={column} scope="col" className={TH}>
                  {t(`table.${column}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {coupons.map((coupon) => (
              <tr
                key={coupon.id}
                onClick={openRow}
                className="border-sand-100 hover:bg-sand-50 cursor-pointer border-b align-top transition-colors last:border-0"
              >
                <td className="px-5 py-3.5">
                  <StatePill active={coupon.active} />
                </td>
                <th scope="row" className="px-5 py-3.5 text-left font-normal">
                  <Link
                    href={couponHref(coupon.id)}
                    aria-label={t("list.openRow", { code: coupon.code })}
                    data-row-link
                    className={ROW_LINK}
                  >
                    {coupon.code}
                  </Link>
                </th>
                <td className="text-petroleum-700 px-5 py-3.5">
                  {coupon.name}
                </td>
                <td className="text-petroleum-700 px-5 py-3.5 whitespace-nowrap tabular-nums">
                  {w.discount(coupon)}
                </td>
                <td className="text-petroleum-500 px-5 py-3.5">
                  {w.scope(coupon)}
                </td>
                <td className="text-petroleum-500 px-5 py-3.5">
                  {w.who(coupon)}
                  <Chips coupon={coupon} />
                </td>
                <td className="text-petroleum-700 px-5 py-3.5 whitespace-nowrap tabular-nums">
                  {w.uses(coupon)}
                  {w.exhausted(coupon) && (
                    <span className="text-petroleum-400 block text-xs">
                      {t("list.usesExhausted")}
                    </span>
                  )}
                </td>
                <td className="text-petroleum-500 px-5 py-3.5 text-xs">
                  {w.validity(coupon)}
                  <DateChip expired={w.expired(coupon)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile cards */}
      <ul className="divide-sand-100 divide-y md:hidden">
        {coupons.map((coupon) => (
          <MobileRowCard
            key={coupon.id}
            onClick={openRow}
            title={
              <span className="flex items-center gap-3">
                <StatePill active={coupon.active} />
                <Link
                  href={couponHref(coupon.id)}
                  aria-label={t("list.openRow", { code: coupon.code })}
                  data-row-link
                  className={`${ROW_LINK} inline-flex min-h-11 items-center`}
                >
                  {coupon.code}
                </Link>
              </span>
            }
            description={coupon.name}
            facts={[
              { label: t("table.discount"), value: w.discount(coupon) },
              { label: t("table.appliesTo"), value: w.scope(coupon) },
              {
                label: t("table.who"),
                value: (
                  <>
                    {w.who(coupon)}
                    <Chips coupon={coupon} />
                  </>
                ),
              },
              {
                label: t("table.uses"),
                value: w.exhausted(coupon)
                  ? `${w.uses(coupon)} · ${t("list.usesExhausted")}`
                  : w.uses(coupon),
              },
              {
                label: t("table.validity"),
                value: (
                  <>
                    {w.validity(coupon)}
                    <DateChip expired={w.expired(coupon)} />
                  </>
                ),
              },
            ]}
          />
        ))}
      </ul>
    </div>
  );
}
