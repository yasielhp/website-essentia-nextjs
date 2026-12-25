"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { syncAllCalendars } from "@/services/calendar.client";
import { notifySuccess, notifyWarning } from "@/lib/feedback";

/**
 * One button that puts every missing booking on its calendar.
 *
 * Calendars were connected one at a time and synced one at a time, from the
 * screen that owned each connection, and nothing told an administrator which
 * of them had fallen behind — a booking taken while a token was expired simply
 * never appeared. This walks all of them.
 *
 * Lives in the administrator's account, under their Google Calendar
 * connection, since that is where the calendars are managed.
 *
 * Repeating it is free: only bookings whose row carries no `google_event_id`
 * are sent, so a second run finds nothing to do.
 */
export function CalendarSyncCard() {
  const t = useTranslations("dashboard.settings.calendarSync");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<{
    ok: boolean;
    synced?: number;
    calendars?: number;
    failed?: number;
    error?: string;
  } | null>(null);

  async function handleSync() {
    setRunning(true);
    setResult(null);
    try {
      const reply = await syncAllCalendars();
      setResult(reply);
      if (!reply.ok) return;
      const done = t("done", {
        synced: reply.synced ?? 0,
        calendars: reply.calendars ?? 0,
      });
      if (reply.failed)
        notifyWarning(`${done} · ${t("failedCount", { n: reply.failed })}`);
      else notifySuccess(done);
    } catch {
      setResult({ ok: false, error: t("failed") });
    } finally {
      setRunning(false);
    }
  }

  return (
    <div>
      <h3 className="text-petroleum-500 mb-1 text-sm font-semibold">
        {t("title")}
      </h3>
      <p className="text-petroleum-400 mb-4 text-sm leading-relaxed">
        {t("description")}
      </p>

      <div className="flex flex-wrap items-center gap-4">
        <Button
          type="button"
          variant="solid"
          size="md"
          onClick={() => void handleSync()}
          disabled={running}
        >
          {running ? t("running") : t("action")}
        </Button>

        {result && !result.ok && (
          <p role="alert" className="text-sm text-red-600">
            {result.error ?? t("failed")}
          </p>
        )}
      </div>
    </div>
  );
}
