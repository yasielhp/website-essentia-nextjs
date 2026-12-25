"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { BONUS_STATE_CLASS, bonusHref, bonusState } from "@/lib/bonuses/state";
import type { ContactBonus } from "@/types/bonus";
import { localDateStr } from "@/utils/format";
import { shortDate } from "../../contacts/[id]/consent-date";

/**
 * The bonus a booking draws its session from (the owner's, 2026-12-25), beside
 * the coupon's card and in its shape. The whole card opens that bonus on the
 * client's page, where it is changed or voided.
 */
export function BonusCard({
  bonus,
  contactId,
}: {
  bonus: ContactBonus;
  contactId: string;
}) {
  const t = useTranslations("dashboard.bookings.bonus");
  const tBonuses = useTranslations("dashboard.bonuses");
  const tState = useTranslations("dashboard.contacts.detail.bonuses.state");
  const state = bonusState(bonus, localDateStr(new Date()));
  const facts = [
    {
      key: "name",
      value: tBonuses("label", { sessions: bonus.sessionsTotal }),
    },
    { key: "used", value: `${bonus.used}/${bonus.sessionsTotal}` },
    { key: "expires", value: shortDate(bonus.expiresAt) },
    {
      key: "state",
      value: (
        <span
          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${BONUS_STATE_CLASS[state]}`}
        >
          {tState(state)}
        </span>
      ),
    },
  ] as const;

  return (
    <Link
      href={bonusHref(contactId, bonus.id)}
      className="border-sand-200 hover:border-petroleum-300 focus-visible:ring-petroleum-300 block rounded-2xl border bg-white p-6 transition-colors outline-none focus-visible:ring-2"
    >
      <h2 className="text-petroleum-500 mb-4 text-sm font-semibold">
        {t("title")}
      </h2>
      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {facts.map(({ key, value }) => (
          <div key={key} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-petroleum-400 text-xs">{t(key)}</dt>
            <dd className="text-petroleum-700 text-sm break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </Link>
  );
}
