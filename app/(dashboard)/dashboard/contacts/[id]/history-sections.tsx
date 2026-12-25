"use client";

import { useState } from "react";
import type { ContactBonus } from "@/types/bonus";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { serviceLocaleOf, serviceNameIn } from "@/lib/services/service-name";
import { formatMediumDate, formatPrice } from "@/utils/format";
import { heldEur } from "@/lib/payments/ledger";
import { isPrepaid } from "@/lib/payments/amounts";
import {
  LocationBadge,
  SourceBadge,
  StatusBadge,
} from "@/components/dashboard/booking-cells";
import {
  formatBookingDate,
  formatCreatedDate,
  formatCreatedTime,
  locationDetail,
} from "@/utils/booking-display";
import type {
  ContactBooking as Booking,
  ContactMembership as Membership,
  ContactRaceReg as RaceReg,
  ContactEduReg as EduReg,
} from "@/types/contact";
import { LoadingRegion } from "@/components/dashboard/skeletons";

/**
 * The four views of one person's history: every payment, their bookings, the
 * races they entered and the courses they took.
 *
 * All four used to sit in the detail page along with the form, the delete
 * dialog and the loading reducer — some seven hundred lines, of which this is
 * the part nobody was looking for when they opened the file.
 */
/** Each table's columns, read by its header and by its skeleton. */
const TRANSACTION_COLUMNS = ["type", "concept", "date", "amount", "status"];
const BOOKING_COLUMNS = [
  "created",
  "status",
  "service",
  "location",
  "datetime",
  "reservedBy",
];
const RACE_COLUMNS = ["race", "date", "location", "registered"];
const SESSION_COLUMNS = ["session", "date", "location", "registered"];

/** Rows shown before "See all": enough to see how things stand, short enough to scroll past. */
const PREVIEW_ROWS = 5;

/**
 * The toggle under a long table. Renders nothing when everything already fits,
 * so a short list has no button to press.
 */
function ShowAllToggle({
  total,
  expanded,
  onToggle,
}: {
  total: number;
  expanded: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations("dashboard.contacts.detail");
  if (total <= PREVIEW_ROWS) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className="text-petroleum-500 hover:text-petroleum-700 mt-3 text-sm underline underline-offset-4"
    >
      {expanded ? t("showLess") : t("showAll", { count: total })}
    </button>
  );
}

function RowSkeleton({ heads }: { heads: string[] }) {
  return (
    <LoadingRegion className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-sand-100 border-b text-left">
            {heads.map((head) => (
              <th
                key={head}
                className="text-petroleum-400 pr-4 pb-2.5 font-medium"
              >
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: 2 }).map((_, i) => (
            <tr key={i} className="border-sand-50 border-b last:border-0">
              {heads.map((head) => (
                <td key={head} className="py-3 pr-4">
                  <div className="bg-sand-100 h-4 w-20 animate-pulse rounded" />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </LoadingRegion>
  );
}

/**
 * Everything this contact has transacted, in one list.
 *
 * There is no `transactions` table — the dashboard's transactions screen
 * derives its rows from bookings, memberships and registrations, and this
 * mirrors it for a single person.
 *
 * Rows without an amount are still transactions. Filtering them out hid drafts,
 * memberships and registrations, which is most of what some contacts have.
 *
 * The status is the payment's, not the appointment's. Counting a confirmed
 * booking as "completed" marked all 77 of them settled while every
 * `payment_status` in the database is still `pending` — a column of money
 * saying it had been collected when none of it had.
 */
type TransactionRow = {
  id: string;
  kind: string;
  title: string;
  date: string | null;
  amount: number | null;
  status: string;
  created_at: string | null;
};

/** What a bonus sale collected: nothing when it was given away. */
function bonusCollected(b: ContactBonus): number {
  return b.paidMethod === "free" ? 0 : b.priceEur;
}

function bookingStatus(b: Booking): string {
  if (b.payment_status === "paid") return "completed";
  if (b.payment_status === "deposit_paid") return "deposit_paid";
  // A cancelled appointment is not a pending charge, whatever the payment row
  // still says.
  if (b.status === "cancelled") return "cancelled";
  return b.payment_status ?? "—";
}

const TX_STATUS_STYLES: Record<string, string> = {
  completed: "bg-green-50 text-green-700",
  paid: "bg-green-50 text-green-700",
  active: "bg-green-50 text-green-700",
  confirmed: "bg-green-50 text-green-700",
  deposit_paid: "bg-amber-50 text-amber-700",
  failed: "bg-red-50 text-red-700",
  refunded: "bg-red-50 text-red-700",
  cancelled: "bg-red-50 text-red-700",
};

export function TransactionsSection({
  loading,
  bookings,
  memberships,
  raceRegs,
  eduRegs,
  bonuses,
}: {
  loading: boolean;
  bookings: Booking[];
  memberships: Membership[];
  raceRegs: RaceReg[];
  eduRegs: EduReg[];
  bonuses: ContactBonus[];
}) {
  const t = useTranslations("dashboard.contacts.detail.transactions");
  const tBonuses = useTranslations("dashboard.bonuses");
  const locale = useDashboardLocale();
  const [expanded, setExpanded] = useState(false);
  const rows: TransactionRow[] = [
    ...bookings.map((b) => ({
      id: b.id,
      kind: "Booking",
      title:
        serviceNameIn(locale, { id: b.service_id, title: b.service_title }) ||
        "—",
      date: b.date,
      // Paid for by a bonus or a card, or given away: nothing was collected.
      amount: isPrepaid(b.payment_mode) ? 0 : b.price_eur,
      status: bookingStatus(b),
      created_at: b.created_at,
    })),
    ...memberships.map((m) => ({
      id: m.id,
      kind: "Membership",
      title: m.plan ?? "Membership",
      date: m.start_date,
      amount: null,
      status: m.status ?? "—",
      created_at: m.created_at,
    })),
    ...raceRegs.map((r) => ({
      id: r.id,
      kind: "Race",
      title: r.race?.title ?? "—",
      date: r.race?.date ?? r.created_at,
      amount: null,
      status: "confirmed",
      created_at: r.created_at,
    })),
    // A bonus is money the contact paid the day they bought it; the sessions
    // they take from it carry no amount of their own.
    ...bonuses.map((b) => ({
      id: b.id,
      kind: "Bonus",
      title: tBonuses("label", { sessions: b.sessionsTotal }),
      date: b.purchasedAt,
      amount: bonusCollected(b),
      status: "completed",
      created_at: b.purchasedAt,
    })),
    ...eduRegs.map((r) => ({
      id: r.id,
      kind: "Education",
      title: r.session?.title ?? "—",
      date: r.session?.date ?? r.created_at,
      amount: null,
      status: "confirmed",
      created_at: r.created_at,
    })),
  ].sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));

  // Money returned is not money paid: a refunded booking holds nothing.
  const paidTotal =
    bookings.reduce((sum, b) => sum + heldEur(b), 0) +
    bonuses.reduce((sum, b) => sum + bonusCollected(b), 0);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <span className="text-petroleum-500 text-sm">
          {!loading && t("total", { count: rows.length })}
        </span>
        {!loading && paidTotal > 0 && (
          <span className="text-petroleum-400 text-xs">
            {t("paidToDate")}{" "}
            <span className="text-petroleum-700 font-medium">
              {formatPrice(paidTotal, locale)}
            </span>
          </span>
        )}
      </div>
      {loading ? (
        <RowSkeleton
          heads={TRANSACTION_COLUMNS.map((h) => t(`columns.${h}`))}
        />
      ) : rows.length === 0 ? (
        <p className="text-petroleum-300 text-sm">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-sand-100 border-b text-left">
                {TRANSACTION_COLUMNS.map((h) => (
                  <th
                    key={h}
                    className="text-petroleum-400 pr-4 pb-2.5 font-medium"
                  >
                    {t(`columns.${h}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(expanded ? rows : rows.slice(0, PREVIEW_ROWS)).map((r) => (
                <tr
                  key={`${r.kind}-${r.id}`}
                  className="border-sand-50 border-b last:border-0"
                >
                  <td className="text-petroleum-400 py-3 pr-4 text-xs">
                    {r.kind}
                  </td>
                  <td className="text-petroleum-700 py-3 pr-4 font-medium">
                    {r.title}
                  </td>
                  <td className="text-petroleum-500 py-3 pr-4">
                    {formatMediumDate(r.date, locale)}
                  </td>
                  <td className="text-petroleum-700 py-3 pr-4">
                    {r.amount == null ? "—" : formatPrice(r.amount, locale)}
                  </td>
                  <td className="py-3 pr-4">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${
                        TX_STATUS_STYLES[r.status] ??
                        "bg-sand-100 text-petroleum-500"
                      }`}
                    >
                      {r.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ShowAllToggle
            total={rows.length}
            expanded={expanded}
            onToggle={() => setExpanded((v) => !v)}
          />
        </div>
      )}
    </div>
  );
}

export /**
 * The same table as the bookings list, minus the client column — the page is
 * already about one person. Rows link through to the booking, as they do there.
 */
function BookingsSection({
  loading,
  bookings,
  contactId,
}: {
  loading: boolean;
  bookings: Booking[];
  contactId: string;
}) {
  const t = useTranslations("dashboard");
  const tSection = useTranslations("dashboard.contacts.detail.bookings");
  const locale = useLocale();
  const { push } = useRouter();
  const [expanded, setExpanded] = useState(false);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <span className="text-petroleum-500 text-sm">
          {!loading && tSection("total", { count: bookings.length })}
        </span>
        <Button
          variant="solid"
          size="lg"
          href={`/dashboard/bookings/new?contact=${contactId}`}
        >
          {tSection("new")}
        </Button>
      </div>
      {loading ? (
        <RowSkeleton
          heads={BOOKING_COLUMNS.map((h) => tSection(`columns.${h}`))}
        />
      ) : bookings.length === 0 ? (
        <p className="text-petroleum-300 text-sm">{tSection("empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-sand-100 border-b text-left">
                {BOOKING_COLUMNS.map((h) => (
                  <th
                    key={h}
                    className="text-petroleum-400 pr-4 pb-2.5 font-medium"
                  >
                    {tSection(`columns.${h}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(expanded ? bookings : bookings.slice(0, PREVIEW_ROWS)).map(
                (b) => {
                  const detail = locationDetail(
                    b.location,
                    b.location_address,
                    (number) => t("bookings.room", { number }),
                  );
                  return (
                    <tr
                      key={b.id}
                      onClick={() => push(`/dashboard/bookings/${b.id}`)}
                      className="border-sand-50 hover:bg-sand-50 cursor-pointer border-b transition-colors last:border-0"
                    >
                      <td className="py-3 pr-4">
                        <p className="text-petroleum-500">
                          {/* The row is clickable for a mouse; this is the same
                            destination as something a keyboard can reach. */}
                          <Link
                            href={`/dashboard/bookings/${b.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="rounded outline-offset-2"
                          >
                            {formatCreatedDate(b.created_at, locale)}
                          </Link>
                        </p>
                        <p className="text-petroleum-400 text-xs">
                          {formatCreatedTime(b.created_at, locale)}
                        </p>
                      </td>
                      <td className="py-3 pr-4">
                        <StatusBadge status={b.status} />
                      </td>
                      <td className="py-3 pr-4">
                        <p className="text-petroleum-700 font-medium">
                          {serviceNameIn(serviceLocaleOf(locale), {
                            id: b.service_id,
                            title: b.service_title,
                          }) || "—"}
                        </p>
                        {b.duration && (
                          <p className="text-petroleum-400 text-xs">
                            {b.duration}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <LocationBadge location={b.location} />
                        {detail && (
                          <p className="text-petroleum-400 mt-1 text-xs">
                            {detail}
                          </p>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <p className="text-petroleum-500">
                          {formatBookingDate(b.date, locale)}
                        </p>
                        {b.time && (
                          <p className="text-petroleum-400 text-xs">{b.time}</p>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <SourceBadge role={b.created_by_role} />
                      </td>
                    </tr>
                  );
                },
              )}
            </tbody>
          </table>
          <ShowAllToggle
            total={bookings.length}
            expanded={expanded}
            onToggle={() => setExpanded((v) => !v)}
          />
        </div>
      )}
    </div>
  );
}

export function RaceRegsSection({
  loading,
  raceRegs,
}: {
  loading: boolean;
  raceRegs: RaceReg[];
}) {
  const t = useTranslations("dashboard.contacts.detail.races");
  const locale = useDashboardLocale();
  return (
    <div>
      {loading ? (
        <RowSkeleton heads={RACE_COLUMNS.map((h) => t(`columns.${h}`))} />
      ) : raceRegs.length === 0 ? (
        <p className="text-petroleum-300 text-sm">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-sand-100 border-b text-left">
                {RACE_COLUMNS.map((h) => (
                  <th
                    key={h}
                    className="text-petroleum-400 pr-4 pb-2.5 font-medium"
                  >
                    {t(`columns.${h}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {raceRegs.map((r) => (
                <tr
                  key={r.id}
                  className="border-sand-50 border-b last:border-0"
                >
                  <td className="text-petroleum-700 py-3 pr-4 font-medium">
                    {r.race?.title ?? "—"}
                  </td>
                  <td className="text-petroleum-500 py-3 pr-4">
                    {r.race?.date ? formatMediumDate(r.race.date, locale) : "—"}
                  </td>
                  <td className="text-petroleum-500 py-3 pr-4">
                    {r.race?.location ?? "—"}
                  </td>
                  <td className="text-petroleum-400 py-3">
                    {formatMediumDate(r.created_at, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function EduRegsSection({
  loading,
  eduRegs,
}: {
  loading: boolean;
  eduRegs: EduReg[];
}) {
  const t = useTranslations("dashboard.contacts.detail.education");
  const locale = useDashboardLocale();
  return (
    <div>
      {loading ? (
        <RowSkeleton heads={SESSION_COLUMNS.map((h) => t(`columns.${h}`))} />
      ) : eduRegs.length === 0 ? (
        <p className="text-petroleum-300 text-sm">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-sand-100 border-b text-left">
                {SESSION_COLUMNS.map((h) => (
                  <th
                    key={h}
                    className="text-petroleum-400 pr-4 pb-2.5 font-medium"
                  >
                    {t(`columns.${h}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {eduRegs.map((r) => (
                <tr
                  key={r.id}
                  className="border-sand-50 border-b last:border-0"
                >
                  <td className="text-petroleum-700 py-3 pr-4 font-medium">
                    {r.session?.title ?? "—"}
                  </td>
                  <td className="text-petroleum-500 py-3 pr-4">
                    {r.session?.date
                      ? formatMediumDate(r.session.date, locale)
                      : "—"}
                  </td>
                  <td className="text-petroleum-500 py-3 pr-4">
                    {r.session?.location ?? "—"}
                  </td>
                  <td className="text-petroleum-400 py-3">
                    {formatMediumDate(r.created_at, locale)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────
