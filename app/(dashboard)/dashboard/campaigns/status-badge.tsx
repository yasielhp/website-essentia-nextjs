"use client";

import { useTranslations } from "next-intl";
import type {
  CampaignChannel,
  CampaignStatus,
  RecipientStatus,
} from "@/types/campaign";

/**
 * One pill for both vocabularies: a campaign's state and a recipient's. The
 * colours say the same thing in both — green is done, amber is pending, red
 * needs somebody to look.
 */

const CAMPAIGN_STYLES: Record<CampaignStatus, string> = {
  draft: "bg-sand-100 text-petroleum-500",
  scheduled: "bg-yellow-100 text-yellow-800",
  sending: "bg-blue-100 text-blue-700",
  sent: "bg-green-100 text-green-800",
  cancelled: "bg-sand-200 text-petroleum-400",
  failed: "bg-red-100 text-red-700",
  active: "bg-green-100 text-green-800",
  paused: "bg-yellow-100 text-yellow-800",
};

const RECIPIENT_STYLES: Record<RecipientStatus, string> = {
  queued: "bg-sand-100 text-petroleum-500",
  sending: "bg-blue-100 text-blue-700",
  sent: "bg-sand-100 text-petroleum-500",
  delivered: "bg-green-100 text-green-800",
  opened: "bg-green-100 text-green-800",
  clicked: "bg-green-200 text-green-800",
  bounced: "bg-red-100 text-red-700",
  complained: "bg-red-100 text-red-700",
  failed: "bg-red-100 text-red-700",
};

const PILL =
  "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap";

export function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  const t = useTranslations("dashboard.campaigns.status");
  return (
    <span
      className={`${PILL} ${CAMPAIGN_STYLES[status] ?? CAMPAIGN_STYLES.draft}`}
    >
      {t.has(status) ? t(status) : status}
    </span>
  );
}

/**
 * What a recipient's state is called. WhatsApp has its own words for two of
 * them: read, not delivered.
 */
export function useRecipientStatusLabel(channel: CampaignChannel = "email") {
  const t = useTranslations("dashboard.campaigns.recipientStatus");
  const tWhatsApp = useTranslations(
    "dashboard.campaigns.recipientStatusWhatsApp",
  );
  return (status: RecipientStatus): string =>
    channel === "whatsapp" && tWhatsApp.has(status)
      ? tWhatsApp(status)
      : t.has(status)
        ? t(status)
        : status;
}

export function RecipientStatusBadge({
  status,
  channel = "email",
}: {
  status: RecipientStatus;
  channel?: CampaignChannel;
}) {
  const label = useRecipientStatusLabel(channel);
  return (
    <span
      className={`${PILL} ${RECIPIENT_STYLES[status] ?? RECIPIENT_STYLES.queued}`}
    >
      {label(status)}
    </span>
  );
}
