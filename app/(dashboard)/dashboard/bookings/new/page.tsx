"use client";

import { useState, useRef, useReducer, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { notifySuccess, notifyWarning } from "@/lib/feedback";
import { useRole } from "@/context/role-context";
import { useDashboardLocale } from "@/hooks/use-dashboard-locale";
import { useStaffAvailability } from "@/hooks/use-staff-availability";
import { LocationStep } from "./location-step";
import { ClientStep } from "./client-step";
import { DateTimeStep } from "./datetime-step";
import { ServiceStep, StaffStep, TierStep } from "./steps";
import { MobileCreateBar, NewBookingHeader } from "./new-chrome";
import { useNewBookingData } from "./use-new-booking-data";
import { useStepLabels } from "./use-step-labels";
import {
  announceNewBooking,
  createBooking,
  validateNewBooking,
  type NewBookingDraft,
} from "./create-booking";
import {
  asyncInitial,
  asyncReducer,
  formInitial,
  formReducer,
} from "./form-state";
import { useLocationOptions } from "../_shared/location-options";
import { ToggleRow } from "@/components/dashboard/toggle-row";
import { usableBonus } from "@/lib/bonuses/balance";
import { localDateStr } from "@/utils/format";
import { PaymentFields } from "../_shared/payment-fields";
import type { PayLinkOutcome } from "../_shared/payment-link-reply";
import { resolvePrice } from "./form-state";
import { payLinkBlocker } from "./pay-link";
import { PayLinkResult } from "./pay-link-result";
import { PayLinkSwitch } from "./pay-link-switch";
import { safeDashboardPath } from "@/lib/navigation/safe-dashboard-path";

// ─── Page ─────────────────────────────────────────────────────

function NewBookingPageInner() {
  const t = useTranslations("dashboard.bookings.form");
  const tToasts = useTranslations("dashboard.toasts");
  const tValidation = useTranslations("dashboard.validation");
  const tPayLink = useTranslations("dashboard.bookings.payLink");
  const tPayment = useTranslations("dashboard.bookings.form.payment");
  const tCommon = useTranslations("dashboard.common");
  const locale = useDashboardLocale();
  const locationOptions = useLocationOptions();
  const { push } = useRouter();
  const { role } = useRole();
  const [async_, dispatchAsync] = useReducer(asyncReducer, asyncInitial);
  const [form, dispatchForm] = useReducer(formReducer, formInitial);
  const submittingRef = useRef(false);
  // A booking charged by payment link stays on this page, showing its link:
  // the address can be read only now (see `PayLinkResult`).
  const [created, setCreated] = useState<{
    bookingId: string;
    outcome: PayLinkOutcome;
  } | null>(null);

  const [editingStep, setEditingStep] = useState<
    "service" | "location" | "tier" | "datetime" | null
  >(null);

  const { submitting, error, services, servicesLoading, tiers, tiersLoading } =
    async_;
  const {
    serviceId,
    tierId,
    location,
    roomNumber,
    reservationNumber,
    notes,
    address,
    selectedDate,
    selectedTime,
    calendarView,
    firstName,
    gender,
    language,
    lastName,
    email,
    phone,
    staffId,
    contact,
    marketing,
    appointmentNotices,
    payment,
    bonusOptOut,
    payLink,
  } = form;

  const selectedService = services.find((s) => s.id === serviceId) ?? null;
  const selectedTier = tiers.find((tier) => tier.id === tierId) ?? null;

  const searchParams = useSearchParams();
  const { tierStaff, contactBonuses, redeemBonus } = useNewBookingData({
    serviceId,
    tierId,
    selectedContactId: contact?.id ?? null,
    dispatchAsync,
    dispatchForm,
  });

  const {
    month: availabilityMonth,
    onMonthChange: handleMonthChange,
    openDates,
    timeSlots,
    loadingSlots,
  } = useStaffAvailability({
    serviceId,
    tierId,
    staffId,
    selectedDate,
    durationMinutes: selectedTier?.duration_minutes ?? 60,
  });

  // A partner books into the centre or a hotel room; a home visit is not
  // theirs to offer.
  const allowedLocations =
    role === "partner"
      ? locationOptions.filter(
          (l) => l.id === "centro" || l.id === "habitacion",
        )
      : locationOptions;

  // The bonus a session could be drawn from, if the contact holds one for this
  // session type. Offered on by default; the desk can turn it off.
  const offeredBonus = tierId
    ? // The bonus being redeemed, while its own session type is the one chosen;
      // otherwise whichever of the contact's bonuses fits first.
      redeemBonus && redeemBonus.tierId === tierId
      ? {
          id: redeemBonus.id,
          tierId: redeemBonus.tierId,
          sessionsTotal: redeemBonus.sessionsTotal,
          expiresAt: redeemBonus.expiresAt,
          voidedAt: redeemBonus.voidedAt,
        }
      : usableBonus(
          contactBonuses.map((b) => ({
            id: b.id,
            tierId: b.tierId,
            sessionsTotal: b.sessionsTotal,
            expiresAt: b.expiresAt,
            voidedAt: b.voidedAt,
          })),
          contactBonuses.flatMap((b) =>
            b.bookings.map((u) => ({ bonusId: b.id, status: u.status ?? "" })),
          ),
          tierId,
          localDateStr(new Date()),
        )
    : null;
  const offeredDetail = offeredBonus
    ? contactBonuses.find((b) => b.id === offeredBonus.id)
    : undefined;
  const bonusId = offeredBonus && !bonusOptOut ? offeredBonus.id : null;
  // The link needs the centre, an hour, no bonus and no money at the counter;
  // the switch says which is missing, and is only ever ON while all hold.
  const payLinkBlock = payLinkBlocker({
    location,
    tierId,
    selectedDate,
    selectedTime,
    bonusId,
    payment,
  });
  const payLinkOn = payLink && payLinkBlock === null;

  const { locationLabel, datetimeLabel } = useStepLabels({
    location,
    allowedLocations,
    reservationNumber,
    roomNumber,
    address,
    selectedDate,
    selectedTime,
    locale,
  });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    dispatchAsync({ type: "SET_ERROR", payload: null });

    const draft: NewBookingDraft = {
      ...form,
      service: selectedService,
      tier: selectedTier,
      role,
      bonusId,
      payLink: payLinkOn,
    };

    const invalid = validateNewBooking(draft, {
      serviceRequired: tValidation("serviceRequired"),
      clientRequired: t("errors.clientRequired"),
      firstNameRequired: tValidation("firstNameRequired"),
      emailRequired: tValidation("emailRequired"),
      emailInvalid: tValidation("emailInvalid"),
      reservationRequired: t("errors.reservationRequired"),
      languageRequired: `${t("fields.language")}: ${tCommon("selectRequired")}`,
      paymentStatusRequired: `${tPayment("status")}: ${tCommon("selectRequired")}`,
    });
    if (invalid) {
      dispatchAsync({ type: "SET_ERROR", payload: invalid });
      return;
    }

    // Guarded by a ref rather than by `submitting`: a second click lands before
    // React has re-rendered with the flag set, and two clicks are two bookings.
    if (submittingRef.current) return;
    submittingRef.current = true;
    dispatchAsync({ type: "SUBMIT_START" });

    const result = await createBooking(draft, {
      sessionExpired:
        "Your session expired. Please sign in again and try once more.",
      createFailed: t("errors.createFailed"),
      slotTaken: t("errors.slotTaken"),
      payLinkUnavailable: tPayLink("errors.unavailable"),
    });

    dispatchAsync({ type: "SUBMIT_END" });

    if (!result.ok) {
      submittingRef.current = false;
      dispatchAsync({ type: "SET_ERROR", payload: result.error });
      return;
    }

    // Waiting for her payment is not a confirmed booking: nothing is
    // announced (the payment webhook sends it all when she pays), and the page
    // stays to show the link. `submittingRef` stays set, so the form that is
    // gone cannot be pressed again.
    if (result.payLink) {
      if (result.contactFailed) notifyWarning(tToasts("contactNotLinked"));
      else notifySuccess(tToasts("bookingCreated"));
      setCreated({ bookingId: result.bookingId, outcome: result.payLink });
      return;
    }

    const clientTold = await announceNewBooking(result.bookingId, draft);

    // What could not be done already says the booking is made. An email that
    // did not go out is told even when something else failed too.
    const problems = [
      result.bonusFailed
        ? ("bonusNotApplied" as const)
        : result.contactFailed
          ? ("contactNotLinked" as const)
          : null,
      clientTold ? null : ("clientNotNotified" as const),
    ].filter((problem) => problem !== null);
    for (const problem of problems) notifyWarning(tToasts(problem));
    if (problems.length === 0) notifySuccess(tToasts("bookingCreated"));
    // A bonus that could not be applied is retried from the booking's own page.
    // Otherwise back to where the booking was started from: an explicit
    // `returnTo` inside the dashboard, or the contact's Bonuses tab when it
    // was started by redeeming one.
    const contactParam = searchParams.get("contact");
    const returnTo =
      safeDashboardPath(searchParams.get("returnTo")) ??
      (redeemBonus && contactParam
        ? `/dashboard/contacts/${encodeURIComponent(contactParam)}?tab=bonuses`
        : null);
    push(
      result.bonusFailed
        ? `/dashboard/bookings/${result.bookingId}`
        : (returnTo ?? "/dashboard/bookings"),
    );
  }

  if (created) {
    return (
      <PayLinkResult
        bookingId={created.bookingId}
        outcome={created.outcome}
        locale={locale}
      />
    );
  }

  return (
    <div className="px-6 py-8 lg:px-10">
      <form onSubmit={(e) => void handleSubmit(e)} noValidate>
        <NewBookingHeader submitting={submitting} error={error} />

        <div className="space-y-3">
          {/* ── Step 1: Service ── */}
          <ServiceStep
            services={services}
            loading={servicesLoading}
            selectedService={selectedService}
            editing={editingStep === "service"}
            onEdit={() => setEditingStep("service")}
            onDone={() => setEditingStep(null)}
            dispatchForm={dispatchForm}
          />

          {/* ── Step 2: Location ── */}
          {serviceId && (
            <LocationStep
              location={location}
              address={address}
              reservationNumber={reservationNumber}
              roomNumber={roomNumber}
              allowedLocations={allowedLocations}
              locationLabel={locationLabel}
              submitting={submitting}
              editing={editingStep === "location"}
              onEdit={() => setEditingStep("location")}
              onDone={() => setEditingStep(null)}
              dispatchForm={dispatchForm}
            />
          )}

          {/* ── Step 3: Session type ── */}
          {serviceId && location && editingStep !== "location" && (
            <TierStep
              tiers={tiers}
              loading={tiersLoading}
              tierId={tierId}
              selectedTier={selectedTier}
              location={location}
              editing={editingStep === "tier"}
              onEdit={() => setEditingStep("tier")}
              onDone={() => setEditingStep(null)}
              dispatchForm={dispatchForm}
            />
          )}

          {/* ── Step 3b: who performs it, among those assigned to the tier ── */}
          {tierId !== "" && tierStaff.length > 0 && (
            <StaffStep
              staffId={staffId}
              tierStaff={tierStaff}
              dispatchForm={dispatchForm}
            />
          )}

          {/* ── Step 4: Date & Time ──
              Only once somebody is chosen: the calendar answers "when is this
              person free", and without a person there is no question. */}
          {tierId && staffId && (
            <DateTimeStep
              selectedDate={selectedDate}
              selectedTime={selectedTime}
              calendarView={calendarView}
              openDates={openDates}
              timeSlots={timeSlots}
              loadingSlots={loadingSlots}
              availabilityMonth={availabilityMonth}
              datetimeLabel={datetimeLabel}
              editing={editingStep === "datetime"}
              onEdit={() => setEditingStep("datetime")}
              onDone={() => setEditingStep(null)}
              onMonthChange={handleMonthChange}
              dispatchForm={dispatchForm}
            />
          )}

          {/* ── Step 5: Client ──
              Last, and only once the appointment itself exists: who it is for
              is the one thing that cannot be worked out from the rest, and
              asking for it before there is an hour to attach it to is asking
              someone to type a name into nothing. */}
          {tierId && staffId && selectedDate && selectedTime && (
            <ClientStep
              firstName={firstName}
              lastName={lastName}
              email={email}
              phone={phone}
              gender={gender}
              language={language}
              notes={notes}
              contact={contact}
              newClient={form.newClient}
              marketing={marketing}
              appointmentNotices={appointmentNotices}
              role={role}
              submitting={submitting}
              dispatchForm={dispatchForm}
            />
          )}

          {/* ── Step 6: Payment ──
              Same moment as the client: money already taken over the phone
              or at the desk belongs to a booking that exists. */}
          {offeredDetail &&
            tierId &&
            staffId &&
            selectedDate &&
            selectedTime && (
              <ToggleRow
                checked={bonusId !== null}
                onToggle={() => dispatchForm({ type: "TOGGLE_BONUS" })}
                label={t("bonus.use", {
                  sessions: offeredDetail.sessionsTotal,
                  n: offeredDetail.remaining,
                })}
                hint={t("bonus.hint")}
                disabled={submitting}
              />
            )}
          {tierId && staffId && selectedDate && selectedTime && (
            <PayLinkSwitch
              checked={payLinkOn}
              blocker={payLinkBlock}
              disabled={submitting}
              onToggle={() =>
                dispatchForm({ type: "SET_PAY_LINK", value: !payLinkOn })
              }
            />
          )}
          {!bonusId &&
            !payLinkOn &&
            tierId &&
            staffId &&
            selectedDate &&
            selectedTime && (
              <PaymentFields
                canGiveFree={role === "admin" || role === "staff"}
                value={payment}
                priceEur={
                  selectedTier ? resolvePrice(selectedTier, location) : null
                }
                onChange={(value) =>
                  dispatchForm({ type: "SET_PAYMENT", value })
                }
                disabled={submitting}
              />
            )}
        </div>

        <MobileCreateBar submitting={submitting} />
      </form>
    </div>
  );
}

export default function NewBookingPage() {
  return (
    <Suspense>
      <NewBookingPageInner />
    </Suspense>
  );
}
