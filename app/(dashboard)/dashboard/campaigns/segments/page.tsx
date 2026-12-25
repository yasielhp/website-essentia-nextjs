"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { getAccessToken } from "@/lib/client-session";
import { Button } from "@/components/ui/button";
import { IconPlus } from "@/components/ui/icons";
import { TableSkeleton } from "@/components/dashboard/skeletons";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { listSegments } from "@/actions/campaigns";
import { EMPTY_AUDIENCE, type SegmentList } from "@/types/campaign";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { formatMediumDate } from "@/utils/format";
import { describeAudience } from "../_form/review-step";
import { segmentKindOf } from "@/lib/campaigns/segment-conditions";
import { SegmentKindBadge } from "./_form/kind-badge";
import { SEGMENT_COLUMNS } from "./columns";

const TH =
  "text-petroleum-400 px-5 py-3 text-left text-xs font-medium whitespace-nowrap";

/**
 * Saved segments: named sets of conditions the campaign form picks from.
 * Built on their own pages, not inside a campaign, so a segment is a thing in
 * its own right — reused, renamed, retired.
 */
export default function SegmentsPage() {
  const t = useTranslations("dashboard.campaigns.segments");
  const tReview = useTranslations("dashboard.campaigns.review");
  const tAudience = useTranslations("dashboard.campaigns.audience");
  const locale = useDashboardLocale();
  const { push } = useRouter();
  const [list, setList] = useState<SegmentList | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void listSegments(getAccessToken())
      // A read that threw is a failed read, not an empty list.
      .catch(() => ({ failed: true as const, everyone: 0, segments: [] }))
      .then((rows) => {
        if (!cancelled) setList(rows);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <div className="px-6 py-8 lg:px-10">
      <div className="mb-6 flex items-center justify-between gap-3">
        <Button href="/dashboard/campaigns/segments/new" className="gap-2">
          <IconPlus />
          {t("new")}
        </Button>
        <Button variant="outline" size="md" href="/dashboard/campaigns">
          {t("back")}
        </Button>
      </div>

      <div className="border-sand-200 overflow-hidden rounded-2xl border bg-white">
        {list === null ? (
          <TableSkeleton
            mobile="table"
            columns={SEGMENT_COLUMNS.map((column) => ({
              ...column,
              label: t(`table.${column.key}`),
            }))}
          />
        ) : list.failed ? (
          <LoadFailed
            onRetry={() => {
              setList(null);
              setAttempt((n) => n + 1);
            }}
          />
        ) : list.segments.length === 0 ? (
          <p className="text-petroleum-400 px-5 py-16 text-center text-sm">
            {t("empty")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-sand-100 border-b">
                  {SEGMENT_COLUMNS.map((column) => (
                    <th
                      key={column.key}
                      className={"align" in column ? `${TH} text-right` : TH}
                    >
                      {t(`table.${column.key}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.segments.map((segment) => {
                  const conditions = describeAudience(
                    { ...EMPTY_AUDIENCE, ...segment.conditions },
                    tReview,
                    tAudience,
                    { locale },
                  );
                  return (
                    <tr
                      key={segment.id}
                      onClick={() =>
                        push(`/dashboard/campaigns/segments/${segment.id}`)
                      }
                      className="border-sand-100 hover:bg-sand-50 cursor-pointer border-b transition-colors last:border-0"
                    >
                      <td className="text-petroleum-500 px-5 py-3.5 text-xs whitespace-nowrap">
                        {formatMediumDate(segment.created_at, locale)}
                      </td>
                      <td className="text-petroleum-700 px-5 py-3.5 font-medium">
                        <span className="flex flex-wrap items-center gap-2">
                          {/* The row opens it for a mouse; the name is the link a
                              keyboard and a screen reader reach. */}
                          <Link
                            href={`/dashboard/campaigns/segments/${segment.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="focus-visible:ring-petroleum-500 rounded focus-visible:ring-2 focus-visible:outline-none"
                          >
                            {segment.name}
                          </Link>
                          <SegmentKindBadge conditions={segment.conditions} />
                        </span>
                      </td>
                      <td className="text-petroleum-500 max-w-md truncate px-5 py-3.5 text-xs">
                        {segmentKindOf(segment.conditions) === "list"
                          ? t("listReach", {
                              selected: segment.picked ?? 0,
                              count: segment.count,
                            })
                          : conditions.length > 0
                            ? conditions.join(" · ")
                            : t("noConditions")}
                      </td>
                      <td className="text-petroleum-500 px-5 py-3.5 text-right tabular-nums">
                        {segment.count}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <p className="text-petroleum-400 mt-3 text-xs">{t("countNote")}</p>
    </div>
  );
}
