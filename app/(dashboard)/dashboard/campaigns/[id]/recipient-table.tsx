"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { INPUT_CLASS } from "@/constants/form-styles";
import { formatMediumDate, type SupportedLocale } from "@/utils/format";
import { appointmentLabel } from "@/lib/campaigns/appointment-form";
import {
  offeredStatuses,
  recipientIdentity,
  recipientLastEvent,
  recipientMatches,
  recipientName,
  recipientPasses,
  type RecipientFilters,
} from "@/lib/campaigns/recipient-row";
import { ListFilters } from "@/components/dashboard/list-filters";
import { MobileRowCard } from "@/components/dashboard/mobile-row-card";
import { Pagination } from "@/components/dashboard/pagination";
import { describeRecipientError } from "@/lib/campaigns/report";
import type {
  CampaignChannel,
  CampaignKind,
  CampaignRecipientRow,
} from "@/types/campaign";
import { RecipientStatusBadge, useRecipientStatusLabel } from "../status-badge";

/** Rows on a page: few enough to see the whole table at once (the owner's). */
const PAGE_SIZE = 8;

/**
 * Everyone the campaign went to, with what happened to each. Failures come
 * first (the server orders them so); the search and the
 * filters narrow all of them, not only the page on screen.
 */
export function RecipientTable({
  recipients,
  locale,
  channel = "email",
  kind,
}: {
  recipients: CampaignRecipientRow[];
  locale: SupportedLocale;
  channel?: CampaignChannel;
  kind?: CampaignKind;
}) {
  const t = useTranslations("dashboard.campaigns.detail");
  const tNotes = useTranslations("dashboard.campaigns.detail.notes");
  const tContent = useTranslations("dashboard.campaigns.content");
  const statusLabel = useRecipientStatusLabel(channel);
  const whatsapp = channel === "whatsapp";
  // One client can get several notices from one campaign, one per appointment:
  // the appointment is what tells the rows apart.
  const appointment = kind === "appointment";

  /** The error column: our words for what the send marked, Meta's as they came. */
  const errorText = (error: string | null): string => {
    const note = describeRecipientError(error, kind);
    if (!note) return "";
    return note.kind === "raw"
      ? note.text
      : tNotes.has(note.key)
        ? tNotes(note.key, note.values)
        : (error ?? "");
  };
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<RecipientFilters>({});
  const [page, setPage] = useState(0);

  // By name, address or phone; a phone typed with spaces still finds its number.
  const visible = useMemo(
    () =>
      recipients.filter(
        (r) => recipientMatches(r, query) && recipientPasses(r, filters),
      ),
    [recipients, query, filters],
  );
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  // The list can get shorter under her feet when the report is read again.
  const safePage = Math.min(page, totalPages - 1);
  const rows = visible.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  return (
    <section className="border-sand-200 rounded-2xl border bg-white">
      <div className="border-sand-100 flex flex-col gap-3 border-b px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-petroleum-500 text-sm font-semibold">
          {t("recipients")}
        </h2>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <ListFilters
            filters={[
              {
                key: "status",
                label: t("columns.status"),
                options: offeredStatuses(recipients, filters.status).map(
                  (value) => ({ value, label: statusLabel(value) }),
                ),
              },
              {
                key: "language",
                label: t("columns.language"),
                options: [
                  { value: "es", label: tContent("localeEs") },
                  { value: "en", label: tContent("localeEn") },
                ],
              },
            ]}
            applied={filters}
            onApply={(next) => {
              setFilters(next);
              setPage(0);
            }}
          />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
            placeholder={whatsapp ? t("searchPhone") : t("search")}
            aria-label={whatsapp ? t("searchPhone") : t("search")}
            className={`${INPUT_CLASS} sm:w-64`}
          />
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="text-petroleum-400 px-6 py-10 text-center text-sm">
          {t(recipients.length === 0 ? "noRecipients" : "noMatch")}
        </p>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-sand-100 border-b text-left">
                  {(
                    [
                      whatsapp ? "phone" : "email",
                      ...(appointment ? (["appointment"] as const) : []),
                      "language",
                      "status",
                      "date",
                      "error",
                    ] as const
                  ).map((column) => (
                    <th
                      key={column}
                      className="text-petroleum-400 px-6 py-2.5 text-xs font-medium whitespace-nowrap"
                    >
                      {column === "phone"
                        ? t("columnsPhone")
                        : column === "appointment"
                          ? t("columnsAppointment")
                          : t(`columns.${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.id}
                    className="border-sand-50 border-b last:border-0"
                  >
                    <td className="text-petroleum-700 px-6 py-3 font-medium">
                      {recipientName(row) ? (
                        <>
                          <span className="block">{recipientName(row)}</span>
                          <span className="text-petroleum-400 block text-xs font-normal">
                            {recipientIdentity(row, channel)}
                          </span>
                        </>
                      ) : (
                        recipientIdentity(row, channel)
                      )}
                    </td>
                    {appointment && (
                      <td className="text-petroleum-500 px-6 py-3 text-xs">
                        {appointmentLabel(row.vars) ?? "—"}
                      </td>
                    )}
                    <td className="text-petroleum-500 px-6 py-3 uppercase">
                      {row.language}
                    </td>
                    <td className="px-6 py-3">
                      <RecipientStatusBadge
                        status={row.status}
                        channel={channel}
                      />
                    </td>
                    <td className="text-petroleum-400 px-6 py-3 text-xs whitespace-nowrap">
                      {formatMediumDate(
                        recipientLastEvent(row, channel),
                        locale,
                      )}
                    </td>
                    <td
                      className="text-petroleum-400 max-w-xs truncate px-6 py-3 text-xs"
                      title={errorText(row.error)}
                    >
                      {errorText(row.error)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <ul className="divide-sand-100 divide-y md:hidden">
            {rows.map((row) => {
              const error = errorText(row.error);
              return (
                <MobileRowCard
                  key={row.id}
                  title={recipientName(row) ?? recipientIdentity(row, channel)}
                  description={
                    [
                      recipientName(row) ? recipientIdentity(row, channel) : "",
                      appointment
                        ? `${t("columnsAppointment")}: ${appointmentLabel(row.vars) ?? "—"}`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ") || undefined
                  }
                  facts={[
                    {
                      label: t("columns.language"),
                      value: row.language.toUpperCase(),
                    },
                    {
                      label: t("columns.status"),
                      value: (
                        <RecipientStatusBadge
                          status={row.status}
                          channel={channel}
                        />
                      ),
                    },
                    {
                      label: t("columns.date"),
                      value: formatMediumDate(
                        recipientLastEvent(row, channel),
                        locale,
                      ),
                    },
                    ...(error
                      ? [{ label: t("columns.error"), value: error }]
                      : []),
                  ]}
                />
              );
            })}
          </ul>

          {totalPages > 1 && (
            <Pagination
              page={safePage}
              totalPages={totalPages}
              onPage={setPage}
            />
          )}
        </>
      )}
    </section>
  );
}
