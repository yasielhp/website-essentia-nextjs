import { describe, expect, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { bookableServices } from "@/data/services-data";
import { getDashboardMessages } from "../../../i18n";
import { ServiceSection, TierSection } from "../[id]/edit/form-sections";
import { ServiceStep, TierStep } from "../new/steps";

/**
 * The service and session-type pickers of «Nueva reserva» and of the edit
 * screen, in the dashboard's language. Until 2026-12-09 the Spanish screen
 * described the services in English («Precise manual work to release
 * tension…», `bookableServices`) and wrote prices as «€70». Drawn with the
 * messages the dashboard's layout really hands down (`getDashboardMessages`),
 * so a description the layout does not carry fails here.
 */

type Locale = "es" | "en";
const MESSAGES = {
  es: await getDashboardMessages("es"),
  en: await getDashboardMessages("en"),
};

const render = (node: ReactNode, locale: Locale) =>
  renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      timeZone="Atlantic/Canary"
      messages={MESSAGES[locale]}
      onError={(error) => {
        throw error;
      }}
    >
      {node}
    </NextIntlClientProvider>,
  );

const manual = bookableServices.find((s) => s.id === "manual-therapies")!;
// What `fetchBookableServices` hands the screens: the English title of
// `service_settings` and the English description of `bookableServices`.
const SERVICE = {
  id: manual.id,
  title: "Manual Therapies",
  description: manual.description,
  category: manual.category,
};
const TIER = {
  id: "00000000-0000-4000-8000-000000000001",
  label: "Espira",
  duration_minutes: 60,
  price_eur: 70,
  price_center_eur: 70,
  price_suite_eur: 90,
  image_url: null,
  color: null,
};
const noop = () => {};

const newService = (locale: Locale) =>
  render(
    <ServiceStep
      services={[SERVICE]}
      loading={false}
      selectedService={SERVICE}
      editing
      onEdit={noop}
      onDone={noop}
      dispatchForm={noop}
    />,
    locale,
  );
const editService = (locale: Locale) =>
  render(
    <ServiceSection
      loading={false}
      services={[SERVICE]}
      selectedService={SERVICE}
      onSelect={noop}
    />,
    locale,
  );
const newTier = (locale: Locale) =>
  render(
    <TierStep
      tiers={[TIER]}
      loading={false}
      tierId={TIER.id}
      selectedTier={TIER}
      location="centro"
      editing
      onEdit={noop}
      onDone={noop}
      dispatchForm={noop}
    />,
    locale,
  );
const editTier = (locale: Locale) =>
  render(
    <TierSection
      serviceId={manual.id}
      tiersLoading={false}
      tiers={[TIER]}
      tierId={TIER.id}
      location="centro"
      onSelect={noop}
    />,
    locale,
  );

describe("the service picker describes the service in the dashboard's language", () => {
  for (const [name, draw] of [
    ["new booking", newService],
    ["edit screen", editService],
  ] as const) {
    test(name, () => {
      const es = draw("es");
      expect(es).toContain("Terapias manuales");
      expect(es).toContain(
        "Trabajo manual preciso para liberar la tensión y restaurar la movilidad.",
      );
      expect(es).not.toContain("Precise manual work");
      const en = draw("en");
      expect(en).toContain("Manual Therapies");
      expect(en).toContain("Precise manual work to release tension");
    });
  }
});

describe("the session-type picker writes prices with the project's formatter", () => {
  for (const [name, draw] of [
    ["new booking", newTier],
    ["edit screen", editTier],
  ] as const) {
    test(name, () => {
      const es = draw("es");
      // `formatPrice(70, "es")`: «70,00 €», with a non-breaking space.
      expect(es).toContain("Espira · 60 min · 70,00 €");
      expect(es).not.toContain("€70");
      expect(draw("en")).toContain("Espira · 60 min · €70.00");
    });
  }
});

describe("the layout hands the dashboard one branch of `booking`, and only that", () => {
  test("the services' names and descriptions, nothing else of the public flow", () => {
    for (const locale of ["es", "en"] as const) {
      const booking = MESSAGES[locale].booking;
      expect(Object.keys(booking)).toEqual(["serviceStep"]);
      expect(Object.keys(booking.serviceStep)).toEqual(["services"]);
    }
  });
});
