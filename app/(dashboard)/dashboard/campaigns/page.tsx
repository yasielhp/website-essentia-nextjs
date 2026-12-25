"use client";

import { useEffect, useReducer, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { getAccessToken } from "@/lib/client-session";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { Button } from "@/components/ui/button";
import { IconPlus } from "@/components/ui/icons";
import {
  ListFilters,
  type ListFilter,
} from "@/components/dashboard/list-filters";
import { LoadFailed } from "@/components/dashboard/load-failed";
import { listCampaigns } from "@/actions/campaigns";
import type {
  CampaignChannel,
  CampaignRow,
  CampaignStatus,
} from "@/types/campaign";
import { CampaignTable, campaignHref } from "./campaign-table";

const PAGE_SIZE = 20;

/** The states, in the order a campaign moves through them. */
const STATUSES: CampaignStatus[] = [
  "draft",
  "scheduled",
  "active",
  "paused",
  "sending",
  "sent",
  "cancelled",
  "failed",
];

type Filters = Partial<Record<"channel" | "status", string>>;

type ListState = {
  campaigns: CampaignRow[];
  total: number;
  loading: boolean;
  failed: boolean;
};
type ListAction =
  | { type: "loading" }
  | {
      type: "loaded";
      campaigns: CampaignRow[];
      total: number;
      failed: boolean;
    };

function listReducer(state: ListState, action: ListAction): ListState {
  if (action.type === "loading") return { ...state, loading: true };
  const { campaigns, total, failed } = action;
  return { campaigns, total, failed, loading: false };
}

export default function CampaignsPage() {
  const t = useTranslations("dashboard.campaigns");
  const locale = useDashboardLocale();
  const { push } = useRouter();

  const [{ campaigns, total, loading, failed }, dispatch] = useReducer(
    listReducer,
    { campaigns: [], total: 0, loading: true, failed: false },
  );
  const [page, setPage] = useState(0);
  const [applied, setApplied] = useState<Filters>({});
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    dispatch({ type: "loading" });
    void listCampaigns(getAccessToken(), {
      // The filters offer only these values.
      status: (applied.status ?? "") as CampaignStatus | "",
      channel: (applied.channel ?? "") as CampaignChannel | "",
      page,
      pageSize: PAGE_SIZE,
    })
      .catch(() => ({ campaigns: [], total: 0, failed: true }))
      .then((result) => {
        if (cancelled) return;
        dispatch({
          type: "loaded",
          campaigns: result.campaigns,
          total: result.total,
          failed: result.failed === true,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [page, applied, attempt]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const filters: ListFilter<keyof Filters>[] = [
    {
      key: "channel",
      label: t("table.type"),
      options: (["email", "whatsapp"] as const).map((value) => ({
        value,
        label: t(`channel.${value}`),
      })),
    },
    {
      key: "status",
      label: t("table.status"),
      options: STATUSES.map((value) => ({
        value,
        label: t(`status.${value}`),
      })),
    },
  ];
  const filtering = Object.values(applied).some(Boolean);

  return (
    <div className="px-6 py-8 lg:px-10">
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Button href="/dashboard/campaigns/new" className="gap-2">
          <IconPlus />
          {t("new")}
        </Button>
        <Button
          variant="outline"
          size="md"
          href="/dashboard/campaigns/segments"
        >
          {t("segments.title")}
        </Button>
        <div className="ml-auto">
          <ListFilters
            filters={filters}
            applied={applied}
            onApply={(next) => {
              setApplied(next);
              setPage(0);
            }}
          />
        </div>
      </div>

      {failed && !loading ? (
        <LoadFailed
          className="px-6 py-16"
          onRetry={() => setAttempt((n) => n + 1)}
        />
      ) : (
        <CampaignTable
          campaigns={campaigns}
          loading={loading}
          page={page}
          totalPages={totalPages}
          onPage={setPage}
          onOpen={(campaign) => push(campaignHref(campaign))}
          locale={locale}
          empty={filtering ? t("noMatch") : undefined}
        />
      )}
    </div>
  );
}
