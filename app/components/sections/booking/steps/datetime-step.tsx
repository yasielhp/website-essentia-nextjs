"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, ChevronDown } from "lucide-react";
import type { BookableService } from "@/data/services-data";
import {
  isAvailableDay,
  isSameDay,
  getCalendarDays,
  getCalendarStartColumn,
  getLocalizedMonthName,
  getLocalizedDayNames,
} from "@/utils/calendar-helpers";
import { fetchAvailability, type Availability } from "@/actions/availability";
import { formatCalendarDay, type SupportedLocale } from "@/utils/format";
import { localDateStr } from "@/utils/format";
import { selectionGone, selectionVerified } from "./datetime-selection";

function CalendarView({
  selected,
  onSelect,
  viewYear,
  viewMonth,
  onPrevMonth,
  onNextMonth,
  openDates,
  loadingMonth,
  locale,
}: {
  selected: Date | null;
  onSelect: (d: Date) => void;
  viewYear: number;
  viewMonth: number;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  /** Dates with at least one free hour. Everything else is closed. */
  openDates: Set<string>;
  loadingMonth: boolean;
  locale: string;
}) {
  const t = useTranslations("booking.datetimeStep");
  const today = new Date();
  const days = getCalendarDays(viewYear, viewMonth);
  const startColumn = getCalendarStartColumn(viewYear, viewMonth);
  const monthName = getLocalizedMonthName(locale, viewYear, viewMonth);
  const dayNames = getLocalizedDayNames(locale);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onPrevMonth}
          aria-label={t("prevMonth")}
          className="text-petroleum-400 hover:text-petroleum-700 hover:bg-sand-200 rounded-lg p-2 transition-colors max-md:p-3.5"
        >
          <ChevronLeft size={16} />
        </button>
        <div className="flex items-center gap-2">
          <p className="text-petroleum-700 text-sm font-semibold tracking-wide capitalize">
            {monthName} {viewYear}
          </p>
          {loadingMonth && (
            <span className="border-petroleum-300 size-3 animate-spin rounded-full border border-t-transparent" />
          )}
        </div>
        <button
          type="button"
          onClick={onNextMonth}
          aria-label={t("nextMonth")}
          className="text-petroleum-400 hover:text-petroleum-700 hover:bg-sand-200 rounded-lg p-2 transition-colors max-md:p-3.5"
        >
          <ChevronRight size={16} />
        </button>
      </div>

      <div className="grid grid-cols-7">
        {dayNames.map((d) => (
          <div
            key={d}
            className="text-petroleum-400 py-2 text-center text-xs font-semibold tracking-wide uppercase"
          >
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {days.map((day, i) => {
          const available =
            isAvailableDay(day) && openDates.has(localDateStr(day));
          const isSelected = selected ? isSameDay(day, selected) : false;
          const isToday = isSameDay(day, today);
          return (
            <button
              type="button"
              key={localDateStr(day)}
              // The 1st sits in its own weekday column; the rest follow it.
              style={i === 0 ? { gridColumnStart: startColumn } : undefined}
              disabled={!available}
              onClick={() => available && onSelect(day)}
              className={[
                "flex aspect-square flex-col items-center justify-center rounded-xl text-sm font-medium transition-colors max-sm:aspect-auto max-sm:h-11",
                isSelected
                  ? "bg-petroleum-400 text-sand-50 shadow-sm"
                  : available
                    ? "text-petroleum-700 hover:bg-petroleum-100 border-petroleum-100 bg-petroleum-50 cursor-pointer border"
                    : "text-sand-400 border-sand-200 cursor-not-allowed border opacity-40",
              ].join(" ")}
            >
              {day.getDate()}
              {isToday && !isSelected && (
                <span className="bg-petroleum-400 mt-0.5 size-1 rounded-full" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function DateTimeStep({
  service,
  tierId,
  staffId,
  durationMinutes,
  selectedDate,
  selectedTime,
  draftId,
  onSelectDate,
  onSelectTime,
  onVerifiedChange,
}: {
  service: BookableService;
  /** The chosen session type: its assigned staff decide the hours. */
  tierId: string | null;
  /** Narrows availability to one person once the visitor has picked. */
  staffId?: string | null;
  durationMinutes?: number;
  selectedDate: Date | null;
  selectedTime: string | null;
  /** This visit's own draft: the hour it holds is still hers to pick. */
  draftId?: string | null;
  onSelectDate: (d: Date) => void;
  onSelectTime: (t: string) => void;
  /**
   * Told whenever the chosen day and hour become, or stop being, confirmed by
   * the list for that day. "Next" waits for it.
   */
  onVerifiedChange?: (verified: boolean) => void;
}) {
  const t = useTranslations("booking.datetimeStep");
  const locale = useLocale();
  const dateLocale = locale === "es" ? "es-ES" : "en-GB";
  const today = new Date();
  // A booking picked up again opens on the month of the day it had chosen,
  // not on this one: the hours shown below are that month's.
  const [viewYear, setViewYear] = useState(() =>
    (selectedDate ?? today).getFullYear(),
  );
  const [viewMonth, setViewMonth] = useState(() =>
    (selectedDate ?? today).getMonth(),
  );

  const [view, setView] = useState<"date" | "time">(
    selectedDate ? "time" : "date",
  );

  // What the assigned staff's schedules leave free, by date. Google Calendar
  // is not consulted: it receives the bookings we confirm, it does not decide
  // which hours exist.
  const [availability, setAvailability] = useState<Availability>({});
  const [loadingMonth, setLoadingMonth] = useState(true);
  // The month the list in `availability` is for; none until one arrives.
  const [loaded, setLoaded] = useState<{ year: number; month: number } | null>(
    null,
  );
  // The hour she had chosen was no longer in the list when it arrived.
  const [timeGone, setTimeGone] = useState(false);

  // What is chosen right now, for the list to be checked against when it
  // arrives (it arrives later, and must not judge a choice made since).
  const chosen = useRef({ selectedDate, selectedTime, onSelectTime });
  useEffect(() => {
    chosen.current = { selectedDate, selectedTime, onSelectTime };
  });

  const sessionMinutes =
    durationMinutes ??
    (service.durations.length > 0
      ? parseInt(service.durations[0]!, 10) || 60
      : 60);

  useEffect(() => {
    let cancelled = false;
    const lastDay = new Date(viewYear, viewMonth + 1, 0).getDate();
    const month = String(viewMonth + 1).padStart(2, "0");

    void (
      tierId
        ? fetchAvailability({
            tierId,
            staffId: staffId ?? null,
            from: `${viewYear}-${month}-01`,
            to: `${viewYear}-${month}-${String(lastDay).padStart(2, "0")}`,
            durationMinutes: sessionMinutes,
            excludeDraftId: draftId ?? null,
          })
        : Promise.resolve({} as Availability)
    ).then((result) => {
      if (cancelled) return;
      setAvailability(result);
      setLoaded({ year: viewYear, month: viewMonth });
      setLoadingMonth(false);

      // A day and an hour restored from an earlier visit are only a memory:
      // somebody may have taken the hour since, or it may have passed. If the
      // list no longer has it the choice is dropped, so "next" closes, and she
      // is told why.
      const now = chosen.current;
      if (
        selectionGone({
          availability: result,
          loaded: { year: viewYear, month: viewMonth },
          date: now.selectedDate,
          time: now.selectedTime,
        })
      ) {
        now.onSelectTime("");
        setTimeGone(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [tierId, staffId, draftId, viewYear, viewMonth, sessionMinutes]);

  // "Next" is the parent's, and it opens only on an hour this list has
  // confirmed: until the list for her day is here, a day and an hour in the
  // form (a restored booking has both from the start) prove nothing.
  const verified = selectionVerified({
    availability,
    loaded,
    date: selectedDate,
    time: selectedTime,
  });
  useEffect(() => {
    onVerifiedChange?.(verified);
  }, [verified, onVerifiedChange]);
  // Leaving the step leaves nothing verified behind for the next visit to it.
  useEffect(() => () => onVerifiedChange?.(false), [onVerifiedChange]);

  // A day nobody works, or one whose hours are all taken, is not offered.
  const openDates = useMemo(
    () => new Set(Object.keys(availability)),
    [availability],
  );

  const handleDateSelect = (d: Date) => {
    onSelectDate(d);
    onSelectTime("");
    setTimeGone(false);
    setView("time");
  };

  const handleChangeDate = () => {
    onSelectTime("");
    setTimeGone(false);
    setView("date");
  };

  const handleTimeSelect = (time: string) => {
    onSelectTime(time);
    setTimeGone(false);
  };

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else setViewMonth((m) => m - 1);
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else setViewMonth((m) => m + 1);
  };

  const availableSlots = (
    selectedDate ? (availability[localDateStr(selectedDate)] ?? []) : []
  ).map((time) => ({ time, booked: false }));

  return view === "date" ? (
    <div className="mx-auto inline-block w-full rounded-2xl bg-white p-5 max-sm:p-3">
      <CalendarView
        selected={selectedDate}
        onSelect={handleDateSelect}
        viewYear={viewYear}
        viewMonth={viewMonth}
        onPrevMonth={handlePrevMonth}
        onNextMonth={handleNextMonth}
        openDates={openDates}
        loadingMonth={loadingMonth}
        locale={dateLocale}
      />
    </div>
  ) : (
    <div className="flex flex-col gap-5">
      <button
        type="button"
        onClick={handleChangeDate}
        className="border-sand-300 bg-sand-50 hover:border-petroleum-100 flex w-full items-center justify-between rounded-2xl border p-4 text-left transition-colors duration-200"
      >
        <div className="flex flex-col gap-1">
          <p className="text-petroleum-400 text-xs">{t("date")}</p>
          <p className="text-petroleum-700 font-medium">
            {formatCalendarDay(selectedDate!, locale as SupportedLocale, {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            })}
          </p>
        </div>
        <ChevronDown className="text-petroleum-400 shrink-0" size={16} />
      </button>

      <div className="flex flex-col gap-3">
        <p className="text-petroleum-400 text-sm">{t("availableTimes")}</p>
        {timeGone && (
          <p role="alert" className="text-sm text-red-500">
            {t("timeGone")}
          </p>
        )}
        {loadingMonth ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="bg-sand-100 h-10 animate-pulse rounded-xl max-md:h-11"
              />
            ))}
          </div>
        ) : availableSlots.length === 0 ? (
          <div className="border-sand-200 bg-sand-50 flex flex-col items-center gap-3 rounded-2xl border px-4 py-8 text-center">
            <p className="text-petroleum-500 text-sm font-medium">
              {t("noAvailability")}
            </p>
            <p className="text-petroleum-400 text-xs">{t("tryAnother")}</p>
            <button
              type="button"
              onClick={handleChangeDate}
              className="bg-petroleum-700 hover:bg-petroleum-600 mt-1 rounded-xl px-4 py-2 text-sm font-medium text-white transition-colors max-md:min-h-11"
            >
              {t("chooseAnother")}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {availableSlots.map(({ time }) => (
              <button
                type="button"
                key={time}
                onClick={() => handleTimeSelect(time)}
                className={[
                  "rounded-xl border py-2.5 text-sm font-medium transition-colors max-md:min-h-11",
                  selectedTime === time
                    ? "bg-petroleum-400 border-petroleum-400 text-sand-50 shadow-sm"
                    : "bg-petroleum-50 border-petroleum-100 text-petroleum-700 hover:bg-petroleum-100 cursor-pointer",
                ].join(" ")}
              >
                {time}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
