"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { WHATSAPP_AGENT_PATH } from "@/lib/whatsapp/agent/routes";

/**
 * «Agente de WhatsApp»: a card of Settings that opens the agent's screen. The screen is a page of its own, a step out of Settings (it
 * is not in the sidebar), and decides on the server who may see it: the card
 * only links, so it reads nothing and costs nothing when Settings opens.
 */
export function WhatsAppAgentSettings() {
  const t = useTranslations("dashboard.settings.whatsappAgent");
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <h2 className="font-display text-petroleum-700 text-xl">
        {t("heading")}
      </h2>
      <Button href={WHATSAPP_AGENT_PATH} variant="outline">
        {t("open")}
      </Button>
    </div>
  );
}
