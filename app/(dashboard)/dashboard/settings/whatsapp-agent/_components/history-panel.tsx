"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { getAgentPromptVersion } from "@/actions/whatsapp-agent";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { getAccessToken } from "@/lib/client-session";
import { diffLines } from "@/lib/whatsapp/agent/prompt-diff";
import { formatStamp, clip } from "@/lib/whatsapp/agent/screen-format";
import type { PromptView } from "@/lib/whatsapp/agent/prompts";
import { DiffView } from "./diff-view";

type Loaded =
  { state: "loading" } | { state: "failed" } | { state: "ready"; body: string };

/**
 * The prompt's history, newest first: every version with its state, its date
 * and its note. A version opens to show what RESTORING it would change against
 * the text that is saved now (restoring never overwrites: it makes a new draft,
 * and the draft that was there goes to the history). The text of a version is
 * read when it is opened, one at a time; nothing here writes.
 */
export function HistoryPanel({
  view,
  canRestore,
  onRestore,
}: {
  view: PromptView;
  canRestore: boolean;
  /** Asks to restore a version (the editor asks the person first). */
  onRestore: (version: number, returnTo: string) => void;
}) {
  const t = useTranslations("dashboard.whatsappAgent.history");
  const locale = useDashboardLocale();
  const id = useId();
  const [open, setOpen] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<Record<number, Loaded>>({});

  async function show(version: number) {
    if (open === version) {
      setOpen(null);
      return;
    }
    setOpen(version);
    if (loaded[version]?.state === "ready") return;
    setLoaded((current) => ({ ...current, [version]: { state: "loading" } }));
    let next: Loaded = { state: "failed" };
    try {
      const reply = await getAgentPromptVersion(getAccessToken(), version);
      if (reply.ok) next = { state: "ready", body: reply.entry.body };
    } catch {
      // `failed`, as above.
    }
    setLoaded((current) => ({ ...current, [version]: next }));
  }

  if (view.history.length === 0) {
    return <p className="text-petroleum-400 text-sm">{t("empty")}</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {view.history.map((entry) => {
          const isOpen = open === entry.version;
          const shown = loaded[entry.version];
          const restoreId = `${id}-restore-${entry.version}`;
          return (
            <li
              key={entry.id}
              className="border-sand-200 flex flex-col gap-2 rounded-xl border p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-petroleum-700 text-sm font-medium">
                    {t("version", { version: entry.version })}
                    <span
                      className={`ml-2 inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                        entry.status === "published"
                          ? "bg-green-100 text-green-800"
                          : entry.status === "draft"
                            ? "bg-yellow-100 text-yellow-800"
                            : "bg-sand-100 text-petroleum-500"
                      }`}
                    >
                      {t(`status.${entry.status}`)}
                    </span>
                  </p>
                  <p className="text-petroleum-400 text-xs">
                    {formatStamp(
                      entry.publishedAt ??
                        entry.createdAt ??
                        entry.updatedAt ??
                        "",
                      locale,
                    )}
                  </p>
                  {entry.note && (
                    <p className="text-petroleum-500 mt-0.5 text-xs">
                      {clip(entry.note, 160)}
                    </p>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  aria-expanded={isOpen}
                  onClick={() => void show(entry.version)}
                >
                  {isOpen ? t("hide") : t("view")}
                </Button>
              </div>

              {isOpen && (
                <div className="flex flex-col gap-2">
                  {(shown === undefined || shown.state === "loading") && (
                    <p role="status" className="text-petroleum-400 text-xs">
                      {t("loading")}
                    </p>
                  )}
                  {shown?.state === "failed" && (
                    <p role="alert" className="text-xs text-red-600">
                      {t("failed")}
                    </p>
                  )}
                  {shown?.state === "ready" && (
                    <>
                      <p className="text-petroleum-500 text-xs">
                        {t("diffHeading", { version: entry.version })}
                      </p>
                      <DiffView
                        diff={diffLines(view.working.body, shown.body)}
                      />
                      <div>
                        <Button
                          id={restoreId}
                          size="sm"
                          disabled={!canRestore}
                          onClick={() => onRestore(entry.version, restoreId)}
                        >
                          {t("restore")}
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {view.historyTruncated && (
        <p className="text-petroleum-400 text-xs">{t("truncated")}</p>
      )}
    </div>
  );
}
