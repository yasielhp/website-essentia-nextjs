"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { LocaleTabs } from "@/components/dashboard/locale-tabs";
import { getAccessToken } from "@/lib/client-session";
import { renderCampaignPreview } from "@/actions/campaigns";
import type { CampaignLocale, CampaignLocaleContent } from "@/types/campaign";
import { shownPreview, type RenderedPreview } from "./preview-state";
import { LoadingRegion } from "@/components/dashboard/skeletons";

/**
 * The email as it will look, drawn by the same template that sends it.
 *
 * Rendered on the server and shown in a sandboxed iframe: the HTML is ours,
 * but an iframe keeps the email's styles from bleeding into the dashboard and
 * the dashboard's from bleeding into the email.
 *
 * What was drawn is kept with its language, and only the preview of the
 * language on screen is shown: right after a switch it says "loading" until
 * the new one arrives, never the other language's email for half a second.
 */
export function EmailPreview({
  content,
  locale,
  beside,
}: {
  content: CampaignLocaleContent;
  locale: CampaignLocale;
  /** What goes on the left of the width switch: the campaign's languages. */
  beside?: ReactNode;
}) {
  const id = useId();
  const t = useTranslations("dashboard.campaigns.content");
  const [rendered, setRendered] = useState<RenderedPreview>(null);
  const html = shownPreview(rendered, locale);
  const [width, setWidth] = useState<"mobile" | "desktop">("desktop");

  const contentKey = JSON.stringify(content);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void renderCampaignPreview(
        getAccessToken(),
        JSON.parse(contentKey),
        locale,
      )
        .catch(() => ({ ok: false as const, error: "generic" }))
        .then((result) => {
          if (!cancelled && "html" in result) {
            setRendered({ locale, html: result.html });
          }
        });
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [contentKey, locale]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        {beside}
        <LocaleTabs
          id={`${id}-width`}
          label={t("preview")}
          locales={["desktop", "mobile"] as const}
          active={width}
          onChange={setWidth}
          nameOf={(option) =>
            option === "mobile" ? t("previewMobile") : t("previewDesktop")
          }
        />
      </div>
      <div className="border-sand-200 bg-sand-50 flex justify-center overflow-hidden rounded-2xl border p-3">
        {html === null ? (
          <LoadingRegion label={t("previewLoading")} className="w-full">
            <div className="bg-sand-100 h-160 animate-pulse rounded-xl" />
          </LoadingRegion>
        ) : (
          <iframe
            title={t("preview")}
            srcDoc={html}
            sandbox=""
            className="h-160 max-w-full rounded-xl border-0 bg-white transition-[width]"
            style={{ width: width === "mobile" ? 375 : "100%" }}
          />
        )}
      </div>
    </div>
  );
}
