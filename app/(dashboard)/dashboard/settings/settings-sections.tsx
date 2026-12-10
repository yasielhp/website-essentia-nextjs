"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { BookingsSettings } from "@/components/dashboard/settings/bookings-settings";
import { SubscriptionsSettings } from "@/components/dashboard/settings/subscriptions-settings";
import { BonusPlansSettings } from "@/components/dashboard/settings/bonus-plans-settings";
import { PaymentsSettings } from "@/components/dashboard/settings/payments-settings";
import {
  AutomaticMessagesSettings,
  WhatsAppTemplatesSettings,
} from "./messages-cards";
import { WelcomeWindowSettings } from "./welcome-window-card";
import { WhatsAppAgentSettings } from "./whatsapp-agent-card";
import { WhatsAppWelcomeSettings } from "./whatsapp-welcome-card";
import { BlogAutomationSettings } from "./blog-automation-card";
import { WHATSAPP_AGENT_CARD_ID } from "@/lib/whatsapp/agent/routes";

/**
 * One group of settings. Each carries its own heading ("All sessions", "All
 * vouchers"…), so the card adds none: it only gathers what belongs together.
 */
function SettingsCard({ id, children }: { id: string; children: ReactNode }) {
  return (
    <section
      id={`settings-${id}`}
      className="border-sand-200 scroll-mt-20 rounded-2xl border bg-white p-6"
    >
      {children}
    </section>
  );
}

/**
 * Every setting in the dashboard, as cards one under another: sessions,
 * vouchers, subscriptions, payments, the welcome windows (the modal visitors
 * see on entering the site: a table of windows, each configured on a page of
 * its own), and then the automatic messages and the WhatsApp templates (which,
 * like the table of windows, load only when they come near the screen) and,
 * the inbox's automatic welcome (a switch and a text per language), the
 * WhatsApp agent (a card that opens its own page) and, last, the blog's
 * automation (its emergency switch, the approval and the caps). They
 * were tabs, which hid all but one of them behind a click. Who may see this
 * screen is settled on the server, in `page.tsx`.
 */
export function SettingsSections() {
  const t = useTranslations("dashboard.settings");

  return (
    <div className="px-6 py-8 lg:px-10">
      <h1 className="font-display text-petroleum-700 mb-6 text-3xl">
        {t("title")}
      </h1>

      <div className="flex flex-col gap-6">
        <SettingsCard id="bookings">
          <BookingsSettings />
        </SettingsCard>
        <SettingsCard id="bonuses">
          <BonusPlansSettings />
        </SettingsCard>
        <SettingsCard id="subscriptions">
          <SubscriptionsSettings />
        </SettingsCard>
        <SettingsCard id="payments">
          <PaymentsSettings />
        </SettingsCard>
        <SettingsCard id="welcome-window">
          <WelcomeWindowSettings />
        </SettingsCard>
        <SettingsCard id="messages">
          <AutomaticMessagesSettings />
        </SettingsCard>
        <SettingsCard id="whatsapp-templates">
          <WhatsAppTemplatesSettings />
        </SettingsCard>
        <SettingsCard id="whatsapp-welcome">
          <WhatsAppWelcomeSettings />
        </SettingsCard>
        <SettingsCard id={WHATSAPP_AGENT_CARD_ID}>
          <WhatsAppAgentSettings />
        </SettingsCard>
        <SettingsCard id="blog-automation">
          <BlogAutomationSettings />
        </SettingsCard>
      </div>
    </div>
  );
}
