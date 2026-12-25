"use client";

import { Suspense, useEffect, useState, useMemo, useRef } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { dateFormatter, numberFormatter } from "@/utils/intl";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/dashboard/pagination";
import { StatCard } from "@/components/dashboard/calendar/stat-card";
import { IconFilter } from "@/components/ui/icons";
import { localDateStr } from "@/utils/format";
import { TransactionList } from "./transaction-list";
import { TransactionSheet } from "./transaction-sheet";
import type { UnifiedRow } from "./types";
import { fetchLedger } from "@/actions/ledger";
import { getAccessToken } from "@/lib/client-session";
import { ledgerTotals } from "@/lib/payments/ledger";
import {
  TRANSACTIONS_PATH,
  requestedTransaction,
} from "@/lib/payments/transaction-link";
import { applyOnEnter } from "@/utils/filter-modal-keys";
import { serviceLocaleOf, serviceNameIn } from "@/lib/services/service-name";

// ─── Constants ────────────────────────────────────────────────

const PAGE_SIZE = 10;

// ─── Filter ───────────────────────────────────────────────────

const fieldCls =
  "border-sand-200 text-petroleum-500 placeholder:text-petroleum-400 w-full rounded-xl border bg-white px-3 py-2.5 text-sm focus:outline-none focus:border-petroleum-300";

type TxFilter = {
  type: string;
  status: string;
  reservedBy: string;
  dateFrom: string;
  dateTo: string;
};
const emptyTxFilter: TxFilter = {
  type: "",
  status: "",
  reservedBy: "",
  dateFrom: "",
  dateTo: "",
};

// ─── Date range picker ────────────────────────────────────────

const DATE_PRESETS = [
  { key: "last7", days: 7 },
  { key: "last30", days: 30 },
  { key: "last90", days: 90 },
  { key: "thisYear", days: -1 },
] as const;

function presetDates(days: number): [string, string] {
  const today = localDateStr(new Date());
  if (days === -1) {
    const d = new Date();
    d.setMonth(0, 1);
    return [localDateStr(d), today];
  }
  const d = new Date();
  d.setDate(d.getDate() - days);
  return [localDateStr(d), today];
}

type Translator = ReturnType<typeof useTranslations<"dashboard">>;

function dateRangeLabel(
  from: string,
  to: string,
  t: Translator,
  locale: string,
): string {
  if (!from && !to) return t("common.dates.all");
  const today = localDateStr(new Date());
  for (const { key, days } of DATE_PRESETS) {
    const [f] = presetDates(days);
    if (from === f && to === today) return t(`common.dates.${key}`);
  }
  const fmt = (s: string) =>
    dateFormatter(locale, { day: "2-digit", month: "short" }).format(
      new Date(s),
    );
  if (from && to)
    return t("common.dates.range", { from: fmt(from), to: fmt(to) });
  if (from) return t("common.dates.fromOnly", { date: fmt(from) });
  return t("common.dates.untilOnly", { date: fmt(to) });
}

function DateRangeButton({
  dateFrom,
  dateTo,
  onChange,
}: {
  dateFrom: string;
  dateTo: string;
  onChange: (from: string, to: string) => void;
}) {
  const t = useTranslations("dashboard");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [localFrom, setLocalFrom] = useState("");
  const [localTo, setLocalTo] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  function handleOpen() {
    setLocalFrom(dateFrom);
    setLocalTo(dateTo);
    setOpen(true);
  }
  function applyRange() {
    onChange(localFrom, localTo);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    }
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const isActive = !!(dateFrom || dateTo);

  return (
    <div className="relative" ref={ref}>
      <Button
        variant={isActive ? "soft" : "outline"}
        size="md"
        onClick={() => (open ? setOpen(false) : handleOpen())}
        className="gap-2"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <line x1="16" y1="2" x2="16" y2="6" />
          <line x1="8" y1="2" x2="8" y2="6" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
        {dateRangeLabel(dateFrom, dateTo, t, locale)}
      </Button>

      {open && (
        <div
          className="border-sand-200 absolute top-full right-0 z-50 mt-2 w-72 rounded-2xl border bg-white p-4 shadow-xl"
          onKeyDown={applyOnEnter(applyRange)}
        >
          <div className="mb-3 flex flex-wrap gap-1.5">
            {DATE_PRESETS.map(({ key, days }) => {
              const [f, until] = presetDates(days);
              const active = dateFrom === f && dateTo === until;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    onChange(f, until);
                    setOpen(false);
                  }}
                  className={[
                    "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                    active
                      ? "bg-petroleum-700 text-white"
                      : "border-sand-200 text-petroleum-500 hover:border-petroleum-300 border",
                  ].join(" ")}
                >
                  {t(`common.dates.${key}`)}
                </button>
              );
            })}
          </div>
          <div className="border-sand-100 mb-3 border-t" />
          <div className="mb-3 grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-petroleum-300 text-xs">
                {t("common.dates.from")}
              </span>
              <input
                type="date"
                value={localFrom}
                onChange={(e) => setLocalFrom(e.target.value)}
                className={fieldCls}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-petroleum-300 text-xs">
                {t("common.dates.to")}
              </span>
              <input
                type="date"
                value={localTo}
                onChange={(e) => setLocalTo(e.target.value)}
                className={fieldCls}
              />
            </label>
          </div>
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                onChange("", "");
                setOpen(false);
              }}
              className="text-petroleum-400 hover:text-petroleum-700 text-sm transition-colors"
            >
              {t("common.dates.clear")}
            </button>
            <Button variant="solid" size="md" onClick={applyRange}>
              {t("common.dates.apply")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function FilterModal({
  pending,
  onChange,
  onApply,
  onClear,
  onClose,
}: {
  pending: TxFilter;
  onChange: (key: keyof TxFilter, value: string) => void;
  onApply: () => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("dashboard");
  return (
    <div
      // Decorative: the click that closes is a convenience for a mouse. The
      // dialog itself is the element inside, and Escape closes it too.
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="flex w-full max-w-sm flex-col gap-5 rounded-2xl bg-white p-6 shadow-xl"
        onKeyDown={applyOnEnter(onApply)}
      >
        <div className="flex items-center justify-between">
          <h3 className="font-display text-petroleum-700 text-xl">
            {t("common.filters")}
          </h3>
          <button
            onClick={onClose}
            aria-label={t("common.close")}
            className="text-petroleum-300 hover:text-petroleum-500 transition-colors"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path
                d="M18 6 6 18M6 6l12 12"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-petroleum-400 text-xs font-medium">
              {t("transactions.filters.type")}
            </span>
            <select
              value={pending.type}
              onChange={(e) => onChange("type", e.target.value)}
              className={fieldCls}
            >
              <option value="">{t("transactions.filters.allTypes")}</option>
              <option value="booking">{t("transactions.types.booking")}</option>
              <option value="membership">
                {t("transactions.types.membership")}
              </option>
              <option value="race">{t("transactions.types.race")}</option>
              <option value="education">
                {t("transactions.types.education")}
              </option>
              <option value="bonus">{t("transactions.types.bonus")}</option>
              <option value="gift">{t("transactions.types.gift")}</option>
              <option value="giftExtra">
                {t("transactions.types.giftExtra")}
              </option>
              <option value="giftUse">{t("transactions.types.giftUse")}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-petroleum-400 text-xs font-medium">
              {t("transactions.filters.status")}
            </span>
            <select
              value={pending.status}
              onChange={(e) => onChange("status", e.target.value)}
              className={fieldCls}
            >
              <option value="">{t("transactions.filters.allStatuses")}</option>
              <option value="completed">
                {t("transactions.status.completed")}
              </option>
              <option value="active">{t("transactions.status.active")}</option>
              <option value="deposit_paid">
                {t("transactions.status.deposit_paid")}
              </option>
              <option value="pending">
                {t("transactions.status.pending")}
              </option>
              <option value="cancelled">
                {t("transactions.status.cancelled")}
              </option>
              <option value="expired">
                {t("transactions.status.expired")}
              </option>
              <option value="failed">{t("transactions.status.failed")}</option>
              <option value="refunded">
                {t("transactions.status.refunded")}
              </option>
            </select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-petroleum-400 text-xs font-medium">
              {t("transactions.filters.reservedBy")}
            </span>
            <select
              value={pending.reservedBy}
              onChange={(e) => onChange("reservedBy", e.target.value)}
              className={fieldCls}
            >
              <option value="">{t("transactions.filters.allSources")}</option>
              <option value="admin">{t("transactions.sources.admin")}</option>
              <option value="staff">{t("transactions.sources.staff")}</option>
              <option value="partner">
                {t("transactions.sources.partner")}
              </option>
              <option value="client">{t("transactions.sources.client")}</option>
              <option value="anonymous">
                {t("transactions.sources.anonymous")}
              </option>
            </select>
          </label>
        </div>
        <div className="flex items-center justify-between pt-1">
          <button
            onClick={onClear}
            className="text-petroleum-400 hover:text-petroleum-700 text-sm transition-colors"
          >
            {t("common.clearAll")}
          </button>
          <Button variant="solid" size="md" onClick={onApply}>
            {t("common.applyFilters")}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────

export default function TransactionsPage() {
  // `useSearchParams` needs a boundary on a page that is built ahead of time.
  return (
    <Suspense>
      <Transactions />
    </Suspense>
  );
}

function Transactions() {
  const { replace } = useRouter();
  const requested = requestedTransaction(useSearchParams());
  const t = useTranslations("dashboard");
  const locale = useLocale();
  // Resolved outside the memo so the dependency is a plain string rather
  // than the translator, which is not guaranteed to be referentially stable.
  const membershipLabel = t("transactions.types.membership");
  const serviceLocale = serviceLocaleOf(locale);
  // Null while loading; "failed" when the server could not answer.
  const [ledger, setLedger] = useState<UnifiedRow[] | "failed" | null>(null);
  const [truncated, setTruncated] = useState(false);
  const loading = ledger === null;

  const [appliedFilter, setAppliedFilter] = useState<TxFilter>(emptyTxFilter);
  const [pendingFilter, setPendingFilter] = useState<TxFilter>(emptyTxFilter);
  const [filterOpen, setFilterOpen] = useState(false);
  const [page, setPage] = useState(0);
  // The transaction whose sheet is open: a click on a row opens it.
  const [opened, setOpened] = useState<UnifiedRow | null>(null);
  const activeFilterCount =
    (appliedFilter.type ? 1 : 0) +
    (appliedFilter.status ? 1 : 0) +
    (appliedFilter.reservedBy ? 1 : 0);

  function openModal() {
    setPendingFilter(appliedFilter);
    setFilterOpen(true);
  }
  function applyFilters() {
    setAppliedFilter(pendingFilter);
    setPage(0);
    setFilterOpen(false);
  }
  function clearFilters() {
    setAppliedFilter(emptyTxFilter);
    setPendingFilter(emptyTxFilter);
    setPage(0);
    setFilterOpen(false);
  }

  useEffect(() => {
    let cancelled = false;
    // Behind a Server Action: the bonus and gift card tables are closed to the
    // browser, and it is the same read the assistants' tool makes.
    fetchLedger(getAccessToken()).then(
      (reply) => {
        if (cancelled) return;
        setLedger(reply.ok ? reply.rows : "failed");
        setTruncated(reply.ok && reply.truncated);
      },
      () => {
        if (!cancelled) setLedger("failed");
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const rows = useMemo(
    () =>
      Array.isArray(ledger)
        ? ledger.map((row) =>
            row.type === "booking"
              ? {
                  ...row,
                  // Stored in English: in the dashboard's language.
                  title:
                    serviceNameIn(serviceLocale, {
                      id: row.serviceId ?? null,
                      title: row.title,
                    }) || "—",
                }
              : row.type === "membership"
                ? { ...row, title: membershipLabel }
                : row,
          )
        : [],
    [ledger, membershipLabel, serviceLocale],
  );

  // A booking, a bonus or a gift card links here to its own line.
  const sheetRow =
    opened ??
    (requested
      ? rows.find((r) => r.type === requested.kind && r.id === requested.id)
      : undefined);

  function closeSheet() {
    setOpened(null);
    // So that reloading the list does not open it again.
    if (requested) replace(TRANSACTIONS_PATH);
  }

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (appliedFilter.type && r.type !== appliedFilter.type) return false;
      if (appliedFilter.status && r.status !== appliedFilter.status)
        return false;
      if (appliedFilter.reservedBy) {
        const role = r.reservedBy ?? "anonymous";
        if (role !== appliedFilter.reservedBy) return false;
      }
      if (appliedFilter.dateFrom && r.created_at) {
        if (r.created_at.slice(0, 10) < appliedFilter.dateFrom) return false;
      }
      if (appliedFilter.dateTo && r.created_at) {
        if (r.created_at.slice(0, 10) > appliedFilter.dateTo) return false;
      }
      return true;
    });
  }, [rows, appliedFilter]);

  const stats = useMemo(() => ledgerTotals(filteredRows), [filteredRows]);
  const euros = numberFormatter(locale, {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  });

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const pageRows = filteredRows.slice(
    page * PAGE_SIZE,
    page * PAGE_SIZE + PAGE_SIZE,
  );

  return (
    <div className="px-6 py-8 lg:px-10">
      {/* Header */}
      <div className="mb-6 flex items-center justify-end gap-2">
        <DateRangeButton
          dateFrom={appliedFilter.dateFrom}
          dateTo={appliedFilter.dateTo}
          onChange={(from, to) => {
            setAppliedFilter((p) => ({ ...p, dateFrom: from, dateTo: to }));
            setPage(0);
          }}
        />
        <Button
          variant={activeFilterCount > 0 ? "soft" : "outline"}
          size="md"
          onClick={openModal}
          className="gap-2"
        >
          <IconFilter />
          {activeFilterCount > 0
            ? t("common.filtersWithCount", { count: activeFilterCount })
            : t("common.filters")}
        </Button>
      </div>

      {ledger === "failed" && (
        <p role="alert" className="mb-4 text-sm text-red-600">
          {t("transactions.loadFailed")}
        </p>
      )}
      {truncated && (
        <p className="text-petroleum-400 mb-4 text-sm">
          {t("transactions.truncated")}
        </p>
      )}

      {/* Two cards of two figures each: the money, and how many. */}
      <div className="mb-8 grid gap-4 sm:grid-cols-2">
        <StatCard
          label={`${t("transactions.stats.revenue")} / ${t("transactions.stats.owed")}`}
          value={`${euros.format(stats.revenue)} / ${euros.format(stats.owed)}`}
          loading={loading}
        />
        <StatCard
          label={`${t("transactions.stats.completed")} / ${t("transactions.stats.total")}`}
          value={`${stats.completed} / ${stats.total}`}
          loading={loading}
        />
      </div>

      <TransactionList
        rows={pageRows}
        loading={loading}
        locale={locale}
        onOpen={setOpened}
      />

      {totalPages > 1 && (
        <div className="border-sand-200 mt-4 rounded-2xl border bg-white">
          <Pagination
            page={page}
            totalPages={totalPages}
            onPage={setPage}
            loading={loading}
            className="border-t-0"
          />
        </div>
      )}

      {sheetRow && (
        <TransactionSheet row={sheetRow} locale={locale} onClose={closeSheet} />
      )}

      {filterOpen && (
        <FilterModal
          pending={pendingFilter}
          onChange={(key, val) =>
            setPendingFilter((p) => ({ ...p, [key]: val }))
          }
          onApply={applyFilters}
          onClear={clearFilters}
          onClose={() => setFilterOpen(false)}
        />
      )}
    </div>
  );
}
