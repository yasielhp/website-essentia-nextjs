"use client";

import { useEffect } from "react";
import { useTranslations } from "next-intl";
import { notifyError, notifySuccess } from "@/lib/feedback";
import { readCalendarReturn } from "./calendar-return";

/**
 * Says once how connecting Google Calendar went, on whatever dashboard screen
 * the callback landed on, and takes the parameters out of the address.
 */
export function CalendarReturnNotice() {
  const t = useTranslations("dashboard.calendarReturn");

  useEffect(() => {
    const result = readCalendarReturn(window.location.href);
    if (!result) return;
    // Cleaned first: a second run of the effect, or a reload, finds nothing.
    window.history.replaceState(null, "", result.clean);
    // After the toaster, a later sibling of the shell, has mounted.
    setTimeout(() => {
      if (result.key === "connected") notifySuccess(t(result.key));
      else notifyError(t(result.key));
    });
  }, [t]);

  return null;
}
