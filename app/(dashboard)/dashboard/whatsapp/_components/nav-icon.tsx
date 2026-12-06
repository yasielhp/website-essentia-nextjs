"use client";

import { useTranslations } from "next-intl";
import { IconChat } from "@/components/ui/icons";
import { useCounts } from "../_lib/counts-browser";
import { badgeText } from "../_lib/unread-cue";

/**
 * The icon of the WhatsApp entry of the menu, with the number of messages
 * nobody has opened drawn over its corner.
 *
 * The entry is for administrators only (`app/constants/nav.tsx` lists it; the
 * sidebar shows the shorter list to staff and partners), so this is only ever
 * mounted for them, in the sidebar and in the phone's drawer. Both share one
 * store and one timer (`counts-store.ts`), which also plays the cue when the
 * number goes up. It is drawn in the corner of the icon so it shows when the
 * sidebar is collapsed to icons.
 */
/** The icon with the number drawn over its corner; the number comes from the caller. */
export function NavIconFrame({ unread }: { unread: number | null }) {
  const t = useTranslations("dashboard.whatsappInbox.list");
  const badge = badgeText(unread);
  return (
    <span className="relative inline-flex">
      <IconChat />
      {badge && (
        <span
          role="img"
          aria-label={t("unread", { count: unread ?? 0 })}
          className="absolute -top-2 -right-2.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] leading-none font-semibold text-white"
        >
          {badge}
        </span>
      )}
    </span>
  );
}

export function WhatsAppNavIcon() {
  const { unread } = useCounts();
  return <NavIconFrame unread={unread} />;
}
