"use client";

import { useCallback, useEffect, useState } from "react";
import type { TemplateLocale } from "@/lib/whatsapp/inbox/template-rules";
import type { ApiResult, TemplateListRead } from "./api";
import { inboxApi } from "./client";

/**
 * Reads the templates the team may answer a conversation with, once when the
 * picker appears and again when its language is changed or the read is
 * retried (it is not polled: a template list changes when somebody in Meta's
 * manager approves one, and the send judges it again anyway). `null` is "not
 * answered yet"; an answer to something no longer asked for never reaches the
 * screen.
 */
export function useTemplateList(
  conversationId: string,
  locale: TemplateLocale | null,
): { result: ApiResult<TemplateListRead> | null; retry: () => void } {
  const [held, setHeld] = useState<{
    key: string;
    result: ApiResult<TemplateListRead>;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = `${conversationId}|${locale ?? ""}|${attempt}`;

  useEffect(() => {
    let active = true;
    void inboxApi
      .templates(conversationId, locale)
      .then((result) => {
        if (active) setHeld({ key, result });
      })
      .catch(() => {
        if (active) setHeld({ key, result: { ok: false, error: "network" } });
      });
    return () => {
      active = false;
    };
  }, [conversationId, locale, key]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { result: held && held.key === key ? held.result : null, retry };
}
