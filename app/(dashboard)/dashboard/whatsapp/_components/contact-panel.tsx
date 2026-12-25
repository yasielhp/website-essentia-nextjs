"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { serviceNameIn } from "@/lib/services/service-name";
import type { ConversationSummary } from "@/lib/whatsapp/inbox/types";
import {
  formatBookingDate,
  formatMediumDate,
  type SupportedLocale,
} from "@/utils/format";
import type { ContactConsents } from "../_lib/contact-view";
import type { ContactPanelLoad } from "../_lib/use-contact-panel";
import { LinesSkeleton } from "@/components/dashboard/skeletons";

/**
 * What the thread says of the person on the other end: who she is in our
 * records, what she has agreed to, and her next session.
 *
 * An administrator reads it before answering (a client who left with a BAJA is
 * answered, since she wrote, but is not sent notices or news), so it is
 * drawn from the contact's own record, never guessed from the conversation. A
 * number that no contact (or more than one) has is said to be unlinked: the
 * conversation still works, with her WhatsApp name and her number.
 *
 * It is drawn inside the sheet her name opens (`contact-sheet.tsx`), as cards:
 * her details, her consents (a yes, a no and a block each in its own colour)
 * and her next session, then the way to her page.
 */

const CARD = "border-sand-200 rounded-2xl border bg-white p-4";
const CARD_TITLE =
  "text-petroleum-500 mb-3 text-xs font-medium tracking-wide uppercase";

/** One block of the sheet: her details, what she agreed to, her next session. */
function Card({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className={CARD}>
      <h3 className={CARD_TITLE}>{title}</h3>
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <dt className="text-petroleum-400">{label}</dt>
      <dd className="text-petroleum-700 text-right [overflow-wrap:anywhere]">
        {value}
      </dd>
    </div>
  );
}

/** What a yes, a no and a block look like: read at a glance before answering. */
const TONE = {
  yes: "bg-green-100 text-green-800",
  no: "bg-sand-100 text-petroleum-500",
  partial: "bg-yellow-100 text-yellow-800",
  blocked: "bg-red-100 text-red-700",
} as const;

function Pill({
  tone,
  children,
}: {
  tone: keyof typeof TONE;
  children: React.ReactNode;
}) {
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[tone]}`}
    >
      {children}
    </span>
  );
}

export function ConsentRows({
  consents,
  locale,
}: {
  consents: ContactConsents;
  locale: SupportedLocale;
}) {
  const t = useTranslations("dashboard.whatsappInbox.contact");
  const appointments =
    consents.appointments === "on" ? (
      <Pill tone="yes">{t("states.on")}</Pill>
    ) : consents.appointments === "blocked" ? (
      <Pill tone="blocked">{t("states.blocked")}</Pill>
    ) : (
      <Pill tone="no">{t("states.off")}</Pill>
    );
  const marketing =
    consents.marketing === "on" ? (
      <Pill tone="yes">{t("states.on")}</Pill>
    ) : consents.marketing === "email_only" ? (
      <Pill tone="partial">{t("states.emailOnly")}</Pill>
    ) : consents.marketing === "whatsapp_only" ? (
      <Pill tone="partial">{t("states.whatsappOnly")}</Pill>
    ) : consents.marketing === "opted_out" ? (
      <Pill tone="blocked">{t("states.blocked")}</Pill>
    ) : (
      <Pill tone="no">{t("states.off")}</Pill>
    );
  return (
    <dl className="flex flex-col gap-2.5">
      <Row label={t("appointments")} value={appointments} />
      <Row label={t("marketing")} value={marketing} />
      <Row
        label={t("stop")}
        value={
          consents.stoppedAt ? (
            <Pill tone="blocked">
              {t("states.stopped", {
                date: formatMediumDate(consents.stoppedAt, locale),
              })}
            </Pill>
          ) : (
            <Pill tone="no">{t("states.notStopped")}</Pill>
          )
        }
      />
    </dl>
  );
}

export function ContactPanel({
  conversation,
  load,
  onRetry,
  locale,
}: {
  conversation: Pick<ConversationSummary, "contact" | "phone" | "displayName">;
  load: ContactPanelLoad;
  onRetry: () => void;
  locale: SupportedLocale;
}) {
  const t = useTranslations("dashboard.whatsappInbox.contact");
  const tCommon = useTranslations("dashboard.common");

  if (conversation.contact === null) {
    return (
      <div className="flex flex-col gap-3">
        <Card title={t("details")}>
          <dl className="flex flex-col gap-2.5">
            <Row label={t("name")} value={conversation.displayName} />
            <Row label={t("phone")} value={conversation.phone} />
          </dl>
        </Card>
        <p className="text-petroleum-400 px-1 text-sm">{t("unlinked")}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Card title={t("details")}>
        <dl className="flex flex-col gap-2.5">
          <Row
            label={t("name")}
            value={
              (load.status === "ready" && load.panel.name) ||
              conversation.displayName
            }
          />
          <Row label={t("phone")} value={conversation.phone} />
          {load.status === "ready" && (
            <>
              <Row label={t("email")} value={load.panel.email ?? "—"} />
              <Row
                label={t("language")}
                value={
                  load.panel.language === "es" || load.panel.language === "en"
                    ? t(`languages.${load.panel.language}`)
                    : "—"
                }
              />
              <Row
                label={t("gender")}
                value={
                  load.panel.gender === "female" ||
                  load.panel.gender === "male" ||
                  load.panel.gender === "other"
                    ? t(`genders.${load.panel.gender}`)
                    : "—"
                }
              />
              <Row
                label={t("birthdate")}
                value={
                  load.panel.birthdate
                    ? formatMediumDate(load.panel.birthdate, locale)
                    : "—"
                }
              />
            </>
          )}
        </dl>
      </Card>

      {load.status === "loading" && (
        <LinesSkeleton lines={4} label={t("loading")} className={CARD} />
      )}
      {load.status === "failed" && (
        <div className={`${CARD} flex items-center justify-between gap-3`}>
          <p role="alert" className="text-petroleum-400 text-sm">
            {t("loadFailed")}
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="text-petroleum-700 text-sm underline"
          >
            {tCommon("retry")}
          </button>
        </div>
      )}
      {load.status === "ready" && (
        <>
          <Card title={t("consents")}>
            <ConsentRows consents={load.panel.consents} locale={locale} />
          </Card>
          <Card title={t("nextBooking")}>
            {load.panel.next ? (
              <div className="flex flex-col gap-0.5 text-sm [overflow-wrap:anywhere]">
                <p className="text-petroleum-700 font-medium">
                  {serviceNameIn(locale, {
                    id: load.panel.next.serviceId,
                    title: load.panel.next.serviceTitle,
                  })}
                </p>
                <p className="text-petroleum-500">
                  {load.panel.next.time
                    ? t("bookingAt", {
                        date: formatBookingDate(load.panel.next.date, locale),
                        time: load.panel.next.time,
                      })
                    : formatBookingDate(load.panel.next.date, locale)}
                </p>
              </div>
            ) : (
              <p className="text-petroleum-400 text-sm">{t("noNextBooking")}</p>
            )}
          </Card>
        </>
      )}

      <Link
        href={`/dashboard/contacts/${conversation.contact.id}`}
        prefetch={false}
        className="border-petroleum-700 text-petroleum-700 hover:bg-petroleum-50 focus-visible:ring-petroleum-500 mt-1 inline-flex h-10 items-center justify-center rounded-full border px-5 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none"
      >
        {t("open")}
      </Link>
    </div>
  );
}
