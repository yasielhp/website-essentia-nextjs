import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import es from "../../../../../messages/es/dashboard.json";
import en from "../../../../../messages/en/dashboard.json";
import { DateTimeSection } from "../[id]/edit/form-sections";
import { DateTimeStep } from "./datetime-step";

/**
 * «Fecha y hora» of «Nueva reserva» and of the edit screen, in the dashboard's
 * own language (`DASHBOARD_LOCALE`): the heading, the label of the day's button
 * and the day itself were English on the Spanish screen («Date & Time», «Date
 * Friday, 29 January 2027»). A key that is missing throws.
 */

type Locale = "es" | "en";

const render = (node: ReactNode, locale: Locale) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={{ dashboard: locale === "es" ? es : en }}
      onError={(error) => {
        throw error;
      }}
    >
      {node}
    </NextIntlClientProvider>,
  );

// A Friday.
const DAY = new Date(2027, 0, 29);
const noop = () => {};

const newStep = (locale: Locale) =>
  render(
    <DateTimeStep
      selectedDate={DAY}
      selectedTime=""
      calendarView="time"
      openDates={new Set()}
      timeSlots={[{ time: "10:00", booked: false }]}
      loadingSlots={false}
      availabilityMonth={{ year: 2027, month: 0 }}
      datetimeLabel=""
      editing
      onEdit={noop}
      onDone={noop}
      onMonthChange={noop}
      dispatchForm={noop}
    />,
    locale,
  );

const editSection = (locale: Locale) =>
  render(
    <DateTimeSection
      calendarView="time"
      selectedDate={DAY}
      selectedTime=""
      viewYear={2027}
      viewMonth={0}
      onPrevMonth={noop}
      onNextMonth={noop}
      fullyBlockedDates={new Set()}
      loadingMonth={false}
      loadingSlots={false}
      timeSlots={[{ time: "10:00", booked: false }]}
      onSelectDate={noop}
      onSelectTime={noop}
      onChangeView={noop}
    />,
    locale,
  );

describe("the date and time, in the dashboard's language", () => {
  for (const [name, draw] of [
    ["new booking", newStep],
    ["edit screen", editSection],
  ] as const) {
    test(`${name}: Spanish heading, label and day; nothing English left`, () => {
      const html = draw("es");
      expect(html).toContain("Fecha y hora");
      expect(html).toContain(">Fecha</p>");
      expect(html).toContain("viernes, 29 de enero de 2027");
      expect(html).toContain("Horas disponibles");
      expect(html).not.toContain("Date &amp; Time");
      expect(html).not.toContain(">Date</p>");
      expect(html).not.toContain("Friday");
      expect(html).not.toContain("Available times");
    });

    test(`${name}: English in the English dashboard`, () => {
      const html = draw("en");
      expect(html).toContain("Date &amp; Time");
      expect(html).toContain(">Date</p>");
      expect(html).toContain("Friday, 29 January 2027");
      expect(html).toContain("Available times");
    });
  }
});
