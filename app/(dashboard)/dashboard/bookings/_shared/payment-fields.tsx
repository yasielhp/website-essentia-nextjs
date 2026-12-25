"use client";

import { useTranslations } from "next-intl";
import { OptionSelect } from "@/components/ui/option-select";
import { INPUT_CLASS } from "@/constants/form-styles";
import type { BalanceMethod } from "@/types/booking";

/** `free` («Gratis»): nothing taken and nothing owed; no amount, no method. */
export type PaymentFormStatus = "pending" | "deposit_paid" | "paid" | "free";

/** What the person at the desk says about the money for one booking. */
export type PaymentValue = {
  status: PaymentFormStatus;
  /** Euros as typed; empty while nothing has been collected. */
  amountPaid: string;
  method: BalanceMethod | "";
};

/**
 * The same on the screen that creates a booking, where nobody has chosen a
 * status yet. What `PaymentFields` hands back always has one.
 */
export type NewPaymentValue = Omit<PaymentValue, "status"> & {
  status: PaymentFormStatus | "";
};

export const NEW_PAYMENT: NewPaymentValue = {
  status: "",
  amountPaid: "",
  method: "",
};

export const EMPTY_PAYMENT: PaymentValue = {
  status: "pending",
  amountPaid: "",
  method: "",
};

/**
 * Since 2026-11-24 there is no deposit: a booking is paid in full or not yet.
 * "Partly paid" (`deposit_paid`) is offered only to a booking that already is,
 * one made with a deposit before then, so it can be shown and saved as it is.
 */
const STATUSES: PaymentFormStatus[] = ["pending", "paid"];
const STATUSES_WITH_PARTIAL: PaymentFormStatus[] = [
  "pending",
  "deposit_paid",
  "paid",
];
const METHODS: BalanceMethod[] = ["cash", "card", "transfer", "other"];

/**
 * A stored row as the form shows it. `failed` and `refunded` have no place in a
 * three-way choice, so they read as `pending`; the edit screen only writes the
 * payment when the value differs from this reading, so they survive a save.
 */
export function paymentValueOf(row: {
  payment_status: string | null;
  payment_mode?: string | null;
  amount_paid_eur: number | string | null;
  balance_settled_method: string | null;
}): PaymentValue {
  if (row.payment_mode === "free") {
    return { status: "free", amountPaid: "", method: "" };
  }
  const status: PaymentFormStatus =
    row.payment_status === "paid" || row.payment_status === "deposit_paid"
      ? row.payment_status
      : "pending";
  const paid = Number(row.amount_paid_eur ?? 0);
  return {
    status,
    amountPaid: paid > 0 ? String(paid) : "",
    method: (row.balance_settled_method as BalanceMethod | null) ?? "",
  };
}

/**
 * The mode a booking written at the desk gets from its payment state. Never
 * `deposit`: there are no new deposits. Money taken in part at the counter is a
 * booking paid at the centre (`none`) with something still owed.
 */
export function paymentModeFor(
  status: PaymentFormStatus,
): "none" | "full" | "free" {
  return status === "free" ? "free" : status === "paid" ? "full" : "none";
}

/** The euros typed, 0 when empty or unreadable. */
export function amountPaidOf(value: NewPaymentValue): number {
  if (
    value.status === "" ||
    value.status === "pending" ||
    value.status === "free"
  ) {
    return 0;
  }
  const n = Number(value.amountPaid.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function PaymentFields({
  value,
  priceEur,
  onChange,
  disabled = false,
  keepPartial = false,
  canGiveFree = false,
}: {
  /** Offers «Gratis»: administrators and staff (the server asks again). */
  canGiveFree?: boolean;
  value: NewPaymentValue;
  /** The price of the booking, used to prefill "paid in full". */
  priceEur: number | null;
  onChange: (next: PaymentValue) => void;
  disabled?: boolean;
  /**
   * The booking was already partly paid when the screen opened (a deposit from
   * before 2026-11-24): "partly paid" stays among the choices so it can be
   * kept. A new booking never gets it.
   */
  keepPartial?: boolean;
}) {
  const t = useTranslations("dashboard.bookings.form.payment");
  const tStatus = useTranslations("dashboard.bookings.paymentStatus");
  const tCommon = useTranslations("dashboard.common");
  const tMethods = useTranslations(
    "dashboard.bookings.detail.payment.dialog.methods",
  );

  // The amount and method belong to a status that says money came in.
  const chosen: PaymentValue | null = value.status
    ? { ...value, status: value.status }
    : null;

  function setStatus(status: PaymentFormStatus) {
    if (status === "pending" || status === "free") {
      onChange({ status, amountPaid: "", method: "" });
      return;
    }
    onChange({
      ...value,
      status,
      amountPaid:
        status === "paid" && !value.amountPaid && priceEur != null
          ? String(priceEur)
          : value.amountPaid,
    });
  }

  return (
    <div className="border-sand-200 rounded-2xl border bg-white p-6">
      <h2 className="text-petroleum-500 mb-4 text-sm font-semibold">
        {t("title")}
      </h2>
      <div className="space-y-4">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="payment-status"
            className="text-petroleum-500 text-xs font-medium"
          >
            {t("status")}
          </label>
          <OptionSelect
            id="payment-status"
            value={value.status}
            options={[
              ...(keepPartial ? STATUSES_WITH_PARTIAL : STATUSES),
              // Kept on a booking already given away, whoever is looking.
              ...(canGiveFree || value.status === "free"
                ? (["free"] as const)
                : []),
            ].map((s) => ({ value: s, label: tStatus(s) }))}
            // Only a status of the list can be picked, never the empty one.
            onChange={(next) => next && setStatus(next)}
            disabled={disabled}
            placeholder={tCommon("selectOption")}
            ariaLabel={t("status")}
          />
        </div>

        {chosen && chosen.status !== "pending" && chosen.status !== "free" && (
          <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="payment-amount"
                className="text-petroleum-500 text-xs font-medium"
              >
                {t("amountPaid")}
              </label>
              <input
                id="payment-amount"
                type="text"
                inputMode="decimal"
                value={value.amountPaid}
                onChange={(e) =>
                  onChange({ ...chosen, amountPaid: e.target.value })
                }
                disabled={disabled}
                className={INPUT_CLASS}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="payment-method"
                className="text-petroleum-500 text-xs font-medium"
              >
                {t("method")}
              </label>
              <OptionSelect
                id="payment-method"
                value={value.method}
                options={METHODS.map((m) => ({ value: m, label: tMethods(m) }))}
                onChange={(method) => onChange({ ...chosen, method })}
                disabled={disabled}
                placeholder={t("methodPlaceholder")}
                ariaLabel={t("method")}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
