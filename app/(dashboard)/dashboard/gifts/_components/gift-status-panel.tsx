"use client";

import { useEffect, useReducer, useState } from "react";
import { fetchTierStaff } from "@/actions/tier-staff";
import { StepCard } from "@/components/dashboard/step-card";
import { Button } from "@/components/ui/button";
import { OptionSelect } from "@/components/ui/option-select";
import { useStaffAvailability } from "@/hooks/use-staff-availability";
import type { GiftCardDetail } from "@/lib/gifts/admin";
import { formatCalendarDay, localDateStr } from "@/utils/format";
import { DateTimeStep } from "../../bookings/new/datetime-step";
import { formInitial, formReducer } from "../../bookings/new/form-state";
import type { GiftCopy } from "../_lib/copy";
import { statusLabel } from "../_lib/view";

/** The select, where the focus goes back when the question is closed. */
export const STATUS_SELECT = "gift-status";

/** The day and hour chosen; null for a session with no calendar. */
export type GiftWhen = { date: string; time: string } | null;

/**
 * Changing where a card is (the owner's, 2026-12-25). «Canjeada» opens the
 * calendar of «Nueva reserva», with the hours at which anybody who does the
 * session is free, and the booking is made with the day and hour chosen. A
 * session nobody is assigned to (the drips) has no hours to offer: it is
 * redeemed without a booking. A redeemed card can only be put back, which asks
 * first.
 */
export function GiftStatusPanel({
  card,
  copy,
  locale,
  busy,
  onRedeem,
  onRestore,
  onBack,
}: {
  card: GiftCardDetail;
  copy: GiftCopy;
  locale: "es" | "en";
  busy: boolean;
  onRedeem: (when: GiftWhen) => void;
  onRestore: () => void;
  onBack: () => void;
}) {
  const redeemed = card.status === "redeemed";
  const other = redeemed
    ? card.deliveredAt
      ? "delivered"
      : "paid"
    : "redeemed";
  const [redeeming, setRedeeming] = useState(false);
  const [form, dispatchForm] = useReducer(formReducer, formInitial);
  const [editing, setEditing] = useState(false);
  /** Whether anybody does this session; null until it is known. */
  const [bookable, setBookable] = useState<boolean | null>(null);
  const { selectedDate, selectedTime, calendarView } = form;

  useEffect(() => {
    if (!redeeming) return;
    let cancelled = false;
    void fetchTierStaff(card.tierId).then(
      (staff) => {
        if (!cancelled) setBookable(staff.length > 0);
      },
      // Not known: the calendar is shown, never a redemption with no booking.
      () => {
        if (!cancelled) setBookable(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [redeeming, card.tierId]);

  const { month, onMonthChange, openDates, timeSlots, loadingSlots } =
    useStaffAvailability({
      serviceId: "",
      tierId: redeeming && bookable ? card.tierId : "",
      staffId: null,
      selectedDate,
      durationMinutes: card.minutes,
    });

  const when =
    selectedDate && selectedTime && !editing
      ? { date: localDateStr(selectedDate), time: selectedTime }
      : null;

  return (
    <div className="space-y-3">
      <StepCard title={copy.columns.status}>
        <OptionSelect
          id={STATUS_SELECT}
          ariaLabel={copy.columns.status}
          value={redeeming ? other : card.status}
          options={[card.status, other].map((status) => ({
            value: status,
            label: statusLabel(copy, status),
          }))}
          // A choice opens the calendar or a question: only on purpose.
          commitOnArrows={false}
          disabled={busy}
          onChange={(status) => {
            if (redeemed) {
              if (status !== card.status) onRestore();
            } else setRedeeming(status === other);
          }}
        />
        {redeeming && bookable === false && (
          <p className="text-petroleum-400 text-xs">{copy.redeem.noCalendar}</p>
        )}
      </StepCard>

      {redeeming && bookable && (
        <DateTimeStep
          selectedDate={selectedDate}
          selectedTime={selectedTime}
          calendarView={calendarView}
          openDates={openDates}
          timeSlots={timeSlots}
          loadingSlots={loadingSlots}
          availabilityMonth={month}
          datetimeLabel={
            selectedDate
              ? `${formatCalendarDay(selectedDate, locale, {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                })} · ${selectedTime}`
              : ""
          }
          editing={editing}
          onEdit={() => setEditing(true)}
          onDone={() => setEditing(false)}
          onMonthChange={onMonthChange}
          dispatchForm={dispatchForm}
        />
      )}

      <div className="flex gap-3 sm:justify-between">
        <Button
          variant="outline"
          size="md"
          disabled={busy}
          onClick={onBack}
          className="max-sm:flex-1"
        >
          {copy.edit.back}
        </Button>
        {redeeming && (
          <Button
            size="md"
            disabled={busy || bookable === null || (bookable && !when)}
            onClick={() => onRedeem(when)}
            className="max-sm:flex-1"
          >
            {busy ? copy.working : copy.redeem.confirm}
          </Button>
        )}
      </div>
    </div>
  );
}
