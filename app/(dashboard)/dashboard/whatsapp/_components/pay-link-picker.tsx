"use client";

import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { useTranslations } from "next-intl";
import { IconSpinner } from "@/components/ui/icons";
import { serviceNameIn } from "@/lib/services/service-name";
import { parseIsoDate, type SupportedLocale } from "@/utils/format";
import type { PayableBooking } from "../_lib/payable-bookings";
import { dayLabel, type PayLinkNotice } from "../_lib/pay-link";

/**
 * The choice of the payment link: which of her bookings that wait for payment
 * the link is for. It opens above the box, like the field of a link, and each
 * booking is a button with its treatment, its day and its hour (in the
 * dashboard's language: the text that goes to the client is made by the
 * screen, in HER language, and only goes into the draft).
 *
 * Every button is `type="button"`: it stands inside the reply form, and a
 * default button would send the draft. While a link is being made the whole
 * list waits (`busyId` is the one that was pressed), so a second press cannot
 * make a second link. A refusal is said in a line and the list stays, to try
 * again or choose another. Escape and Cancel close it (not while it waits);
 * the arrows move from one booking to the next, and the focus is on the first
 * when it opens.
 */
export function PayLinkPicker({
  bookings,
  busyId,
  disabled,
  notice,
  locale,
  onPick,
  onCancel,
}: {
  bookings: readonly PayableBooking[];
  /** The booking whose link is being made, or null. */
  busyId: string | null;
  /** Something else is going out (a send): nothing can be chosen meanwhile. */
  disabled: boolean;
  notice: PayLinkNotice | null;
  /** The dashboard's language. */
  locale: SupportedLocale;
  onPick: (bookingId: string) => void;
  onCancel: () => void;
}) {
  const t = useTranslations("dashboard.whatsappInbox.reply");
  const tCommon = useTranslations("dashboard.common");
  const root = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const waiting = busyId !== null;

  useEffect(() => {
    root.current
      ?.querySelector<HTMLButtonElement>("button[data-pay-booking]")
      ?.focus();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (!waiting) onCancel();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = [
      ...(root.current?.querySelectorAll<HTMLButtonElement>(
        "button[data-pay-booking]:not(:disabled)",
      ) ?? []),
    ];
    if (buttons.length === 0) return;
    event.preventDefault();
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  };

  return (
    <div
      ref={root}
      role="group"
      aria-labelledby={titleId}
      aria-busy={waiting || undefined}
      onKeyDown={onKeyDown}
      className="bg-sand-100 flex flex-col gap-2 rounded-2xl p-2"
    >
      <p id={titleId} className="text-petroleum-500 px-2 pt-1 text-xs">
        {t("payLink.title")}
      </p>
      <ul className="flex flex-col gap-1.5">
        {bookings.map((booking) => {
          const day = parseIsoDate(booking.date);
          return (
            <li key={booking.id}>
              <button
                type="button"
                data-pay-booking={booking.id}
                disabled={waiting || disabled}
                aria-busy={booking.id === busyId || undefined}
                onClick={() => onPick(booking.id)}
                className="border-sand-200 hover:bg-sand-50 focus-visible:ring-petroleum-500 flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border bg-white px-3 py-2 text-left transition-colors outline-none focus-visible:ring-2 disabled:cursor-default disabled:opacity-60"
              >
                <span className="min-w-0">
                  <span className="text-petroleum-700 block truncate text-sm font-medium">
                    {serviceNameIn(locale, {
                      id: booking.serviceId,
                      title: booking.serviceTitle,
                    })}
                  </span>
                  <span className="text-petroleum-400 block text-xs">
                    {t("payLink.when", {
                      day: day ? dayLabel(day, locale, "UTC") : booking.date,
                      time: booking.time,
                    })}
                  </span>
                </span>
                {booking.id === busyId && (
                  <IconSpinner className="text-petroleum-500 size-4 shrink-0 animate-spin" />
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {waiting && (
        <p role="status" className="text-petroleum-400 px-2 text-xs">
          {t("payLink.making")}
        </p>
      )}
      {!waiting && notice && (
        <p role="alert" className="px-2 text-xs text-red-600">
          {t(`payLink.errors.${notice}`)}
        </p>
      )}
      <div className="flex items-center justify-between gap-2 px-1 pb-1">
        <p className="text-petroleum-400 min-w-0 px-1 text-xs">
          {t("payLink.hint")}
        </p>
        <button
          type="button"
          onClick={onCancel}
          disabled={waiting}
          className="text-petroleum-500 hover:bg-sand-200 h-9 shrink-0 rounded-full px-3 text-sm disabled:opacity-50"
        >
          {tCommon("cancel")}
        </button>
      </div>
    </div>
  );
}
