"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { SideSheet } from "@/components/dashboard/side-sheet";
import { fetchBookingEvents } from "@/actions/booking-events";
import { getAccessToken } from "@/lib/client-session";
import { isAwaitingBankPayment } from "@/lib/bookings/awaiting-payment";
import {
  checkoutFigures,
  paymentAttempts,
  type PaymentAttempt,
  type PaymentOutcome,
} from "@/lib/payments/payment-attempts";
import {
  SOURCE_BADGE,
  StatusBadge,
  TYPE_BADGE,
  buildFormatters,
  formatAmount,
  formatDate,
  formatTime,
  usePaidWithLabel,
  type Formatters,
} from "./transaction-list";
import type { UnifiedRow } from "./types";
import { LinesSkeleton } from "@/components/dashboard/skeletons";

const OUTCOME_CLS: Record<PaymentOutcome, string> = {
  paid: "bg-green-50 text-green-700",
  duplicate: "bg-amber-50 text-amber-700",
  refused: "bg-red-50 text-red-600",
  waiting: "bg-yellow-50 text-yellow-700",
  no_answer: "bg-sand-100 text-petroleum-500",
};

export type PaymentsState =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "ready"; attempts: PaymentAttempt[] };

function when(value: string | null, fmt: Formatters): string {
  if (!value) return "—";
  const time = formatTime(value, fmt);
  return time ? `${formatDate(value, fmt)} · ${time}` : formatDate(value, fmt);
}

function Row({
  label,
  href,
  children,
}: {
  label: string;
  /** Makes the whole row a link. */
  href?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`flex items-start justify-between gap-4 py-2 ${href ? "hover:bg-sand-50 relative transition-colors" : ""}`}
    >
      <dt className="text-petroleum-400 shrink-0 text-sm">{label}</dt>
      <dd className="text-petroleum-700 min-w-0 text-right text-sm break-words">
        {href ? (
          // Its reach is the row's, so a click anywhere on it counts.
          <Link
            href={href}
            className="focus-visible:after:ring-petroleum-300 outline-none after:absolute after:inset-0 focus-visible:after:ring-2"
          >
            {children}
          </Link>
        ) : (
          children
        )}
      </dd>
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-sand-200 mb-4 rounded-2xl border bg-white px-4 py-3">
      <h3 className="text-petroleum-400 mb-1 text-xs font-medium tracking-wide uppercase">
        {title}
      </h3>
      {children}
    </section>
  );
}

function AttemptCard({
  attempt,
  fmt,
}: {
  attempt: PaymentAttempt;
  fmt: Formatters;
}) {
  const t = useTranslations("dashboard.transactions");
  const p = "detail.payments";
  const figures = checkoutFigures(attempt.openedSummary);
  return (
    <li className="border-sand-200 rounded-xl border px-3 py-2">
      <dl className="divide-sand-100 divide-y">
        <Row label={t(`${p}.fields.status`)}>
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${OUTCOME_CLS[attempt.outcome]}`}
          >
            {t(`${p}.outcome.${attempt.outcome}`)}
          </span>
        </Row>
        <Row label={t(`${p}.fields.order`)}>
          {attempt.orderId ? (
            <span className="font-mono select-all">{attempt.orderId}</span>
          ) : (
            t(`${p}.noOrder`)
          )}
        </Row>
        {figures && (
          <Row label={t(`${p}.fields.amount`)}>
            {formatAmount(figures.amountEur, fmt)}
          </Row>
        )}
        {figures?.coupon && (
          <Row label={t(`${p}.fields.coupon`)}>
            {figures.coupon.code}
            <span className="text-petroleum-400 block text-xs">
              −{formatAmount(figures.coupon.discountEur, fmt)}
            </span>
          </Row>
        )}
        {/* Of a payment that went through, the moment it was paid is the only
        one that matters; of the others, how far they got. */}
        {attempt.outcome !== "paid" && attempt.openedAt && (
          <Row label={t(`${p}.fields.opened`)}>
            {when(attempt.openedAt, fmt)}
          </Row>
        )}
        {attempt.answeredAt && (
          <Row
            label={t(
              `${p}.fields.${attempt.outcome === "paid" ? "paidAt" : "answered"}`,
            )}
          >
            {when(attempt.answeredAt, fmt)}
          </Row>
        )}
      </dl>

      {attempt.outcome === "refused" && attempt.reason && (
        <div className="border-sand-100 border-t py-2">
          <p className="text-petroleum-700 text-sm font-medium">
            {t(`redsys.${attempt.reason}.title`)}
          </p>
          <p className="text-petroleum-500 mt-0.5 text-sm">
            {t(`redsys.${attempt.reason}.hint`)}
          </p>
          <p className="text-petroleum-400 mt-1 text-xs">
            {attempt.code
              ? t(`${p}.code`, { code: attempt.code })
              : t(`${p}.noCode`)}
          </p>
        </div>
      )}

      {(attempt.outcome === "waiting" ||
        attempt.outcome === "no_answer" ||
        attempt.outcome === "duplicate") && (
        <p className="border-sand-100 text-petroleum-500 border-t py-2 text-sm">
          {t(`${p}.outcomeHint.${attempt.outcome}`)}
        </p>
      )}

      {/* A checkout line this cannot read is shown as it was written. */}
      {!figures && attempt.openedSummary && (
        <p className="border-sand-100 text-petroleum-400 border-t py-2 text-xs">
          {attempt.openedSummary}
        </p>
      )}
    </li>
  );
}

function BookingPayments({ row, fmt }: { row: UnifiedRow; fmt: Formatters }) {
  const [state, setState] = useState<PaymentsState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const bookingOpen = row.paymentWait
    ? isAwaitingBankPayment(row.paymentWait)
    : false;

  useEffect(() => {
    let cancelled = false;
    // The history is behind a Server Action: it names clients and staff, and
    // it asks `bookingAccess` before it reads anything.
    fetchBookingEvents(getAccessToken(), row.id).then(
      (events) => {
        if (cancelled) return;
        setState({
          kind: "ready",
          attempts: paymentAttempts(events, { now: Date.now(), bookingOpen }),
        });
      },
      () => {
        if (!cancelled) setState({ kind: "failed" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [row.id, bookingOpen, attempt]);

  const retry = useCallback(() => {
    setState({ kind: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  return (
    <PaymentsView state={state} bookingId={row.id} fmt={fmt} onRetry={retry} />
  );
}

/** What the payments card shows for one state of its read; drawn alone in tests. */
export function PaymentsView({
  state,
  bookingId,
  fmt,
  onRetry,
}: {
  state: PaymentsState;
  bookingId: string;
  fmt: Formatters;
  onRetry: () => void;
}) {
  const t = useTranslations("dashboard.transactions.detail.payments");
  return (
    <Card title={t("title")}>
      {state.kind === "loading" && (
        <LinesSkeleton label={t("loading")} className="py-2" />
      )}
      {state.kind === "failed" && (
        <div className="py-2">
          <p className="text-sm text-red-600">{t("failed")}</p>
          <button
            type="button"
            onClick={onRetry}
            className="text-petroleum-500 hover:text-petroleum-700 mt-1 text-sm underline"
          >
            {t("retry")}
          </button>
        </div>
      )}
      {state.kind === "ready" &&
        (state.attempts.length === 0 ? (
          <p className="text-petroleum-500 py-2 text-sm">{t("none")}</p>
        ) : (
          <ul className="flex flex-col gap-2 py-2">
            {state.attempts.map((a, i) => (
              <AttemptCard
                key={a.orderId ?? `attempt-${i}`}
                attempt={a}
                fmt={fmt}
              />
            ))}
          </ul>
        ))}
      <Button
        href={`/dashboard/bookings/${bookingId}`}
        variant="outline"
        className="my-2 w-full"
      >
        {t("openBooking")}
      </Button>
    </Card>
  );
}

/**
 * One transaction, opened from its row (owner's request, 2026-12-15: «poner
 * el motivo del fallo para verlo e identificar el problema»). Its data as the
 * list has it and, for a booking, every online payment attempt with what
 * Redsys answered, a refusal said in words (`redsys-response.ts`).
 */
export function TransactionSheet({
  row,
  locale,
  onClose,
}: {
  row: UnifiedRow;
  locale: string;
  onClose: () => void;
}) {
  const t = useTranslations("dashboard");
  const fmt = useMemo(() => buildFormatters(locale), [locale]);
  const title =
    row.bonusSessions !== undefined
      ? t("bonuses.label", { sessions: row.bonusSessions })
      : row.title;
  const paidWith = usePaidWithLabel()(row);
  const mode = row.paymentWait?.payment_mode;
  const source = row.reservedBy
    ? (SOURCE_BADGE[row.reservedBy] ?? SOURCE_BADGE["anonymous"])
    : null;

  return (
    <SideSheet
      label={t("transactions.detail.title")}
      title={t("transactions.detail.title")}
      closeLabel={t("transactions.detail.close")}
      onClose={onClose}
    >
      <Card title={t("transactions.detail.data")}>
        <dl className="divide-sand-100 divide-y">
          <Row label={t("transactions.detail.fields.type")}>
            <span
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${TYPE_BADGE[row.type].cls}`}
            >
              {t(`transactions.types.${row.type}`)}
            </span>
          </Row>
          <Row label={t("transactions.detail.fields.status")}>
            <StatusBadge status={row.status} />
          </Row>
          <Row label={t("transactions.detail.fields.service")}>
            {title || "—"}
            {row.subtitle && (
              <span className="text-petroleum-400 block text-xs">
                {row.subtitle}
              </span>
            )}
          </Row>
          <Row
            label={t("transactions.detail.fields.client")}
            href={
              row.contactId ? `/dashboard/contacts/${row.contactId}` : undefined
            }
          >
            <span className={row.contactId ? "underline" : undefined}>
              {row.client}
            </span>
            {row.clientEmail && (
              <span className="text-petroleum-400 block text-xs">
                {row.clientEmail}
              </span>
            )}
          </Row>
          {row.date && (
            <Row label={t("transactions.detail.fields.date")}>
              {formatDate(row.date, fmt)}
            </Row>
          )}
          <Row label={t("transactions.detail.fields.created")}>
            {when(row.created_at, fmt)}
          </Row>
          {row.coupon && (
            <>
              <Row label={t("transactions.detail.fields.price")}>
                {formatAmount(row.coupon.listEur, fmt)}
              </Row>
              <Row
                label={t("transactions.paidWith.coupon", {
                  code: row.coupon.code,
                })}
              >
                −{formatAmount(row.coupon.discountEur, fmt)}
              </Row>
            </>
          )}
          <Row label={t("transactions.detail.fields.amount")}>
            {formatAmount(row.amount, fmt, row.listAmount)}
          </Row>
          {(row.owed ?? 0) > 0 && (
            <Row label={t("transactions.detail.fields.owed")}>
              {formatAmount(row.owed ?? 0, fmt)}
            </Row>
          )}
          {(paidWith ||
            (mode && t.has(`bookings.detail.payment.mode.${mode}`))) && (
            <Row label={t("transactions.detail.fields.mode")}>
              {paidWith ?? t(`bookings.detail.payment.mode.${mode}`)}
            </Row>
          )}
          {source && row.reservedBy && (
            <Row label={t("transactions.detail.fields.reservedBy")}>
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${source.cls}`}
              >
                {t(`transactions.sources.${row.reservedBy}`)}
              </span>
            </Row>
          )}
        </dl>
      </Card>

      {row.type === "booking" && <BookingPayments row={row} fmt={fmt} />}
    </SideSheet>
  );
}
