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

/**
 * What the thread says of the person on the other end: who she is in our
 * records, what she has agreed to, and her next session.
 *
 * An administrator reads it before answering (a client who left with a BAJA is
 * answered, since she wrote, but is not sent notices or news), so it is
 * drawn from the contact's own record, never guessed from the conversation. A
 * number that no contact (or more than one) has is said to be unlinked: the
 * conversation still works, with her WhatsApp name and her number.
 */

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-sm">
      <dt className="text-petroleum-400">{label}</dt>
      <dd className="text-petroleum-700 text-right [overflow-wrap:anywhere]">
        {value}
      </dd>
    </div>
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
    consents.appointments === "on"
      ? t("states.on")
      : consents.appointments === "blocked"
        ? t("states.blocked")
        : t("states.off");
  const marketing =
    consents.marketing === "on"
      ? t("states.on")
      : consents.marketing === "email_only"
        ? t("states.emailOnly")
        : consents.marketing === "whatsapp_only"
          ? t("states.whatsappOnly")
          : consents.marketing === "opted_out"
            ? t("states.blocked")
            : t("states.off");
  return (
    <dl className="flex flex-col gap-1.5">
      <Row label={t("appointments")} value={appointments} />
      <Row label={t("marketing")} value={marketing} />
      <Row
        label={t("stop")}
        value={
          consents.stoppedAt
            ? t("states.stopped", {
                date: formatMediumDate(consents.stoppedAt, locale),
              })
            : t("states.notStopped")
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
      <section
        aria-label={t("heading")}
        className="flex flex-col gap-2 px-4 py-3"
      >
        <dl className="flex flex-col gap-1.5">
          <Row label={t("phone")} value={conversation.phone} />
        </dl>
        <p className="text-petroleum-400 text-sm">{t("unlinked")}</p>
      </section>
    );
  }

  return (
    <section
      aria-label={t("heading")}
      className="flex flex-col gap-3 px-4 py-3"
    >
      <dl className="flex flex-col gap-1.5">
        <Row label={t("phone")} value={conversation.phone} />
        {load.status === "ready" && load.panel.email && (
          <Row label={t("email")} value={load.panel.email} />
        )}
      </dl>

      {load.status === "loading" && (
        <p role="status" className="text-petroleum-400 text-sm">
          {t("loading")}
        </p>
      )}
      {load.status === "failed" && (
        <div className="flex items-center justify-between gap-3">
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
          <div>
            <h3 className="text-petroleum-500 mb-1.5 text-xs font-medium tracking-wide uppercase">
              {t("consents")}
            </h3>
            <ConsentRows consents={load.panel.consents} locale={locale} />
          </div>
          <div>
            <h3 className="text-petroleum-500 mb-1.5 text-xs font-medium tracking-wide uppercase">
              {t("nextBooking")}
            </h3>
            {load.panel.next ? (
              <p className="text-petroleum-700 text-sm [overflow-wrap:anywhere]">
                {serviceNameIn(locale, {
                  id: load.panel.next.serviceId,
                  title: load.panel.next.serviceTitle,
                })}
                <br />
                {load.panel.next.time
                  ? t("bookingAt", {
                      date: formatBookingDate(load.panel.next.date, locale),
                      time: load.panel.next.time,
                    })
                  : formatBookingDate(load.panel.next.date, locale)}
              </p>
            ) : (
              <p className="text-petroleum-400 text-sm">{t("noNextBooking")}</p>
            )}
          </div>
        </>
      )}

      <Link
        href={`/dashboard/contacts/${conversation.contact.id}`}
        prefetch={false}
        className="text-petroleum-700 text-sm font-medium underline"
      >
        {t("open")}
      </Link>
    </section>
  );
}
