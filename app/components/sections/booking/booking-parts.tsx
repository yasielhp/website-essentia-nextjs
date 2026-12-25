"use client";

import { useTranslations } from "next-intl";
import { Button } from "@components/ui/button";
import { StepNavigation } from "@components/ui/step-navigation";
import { ServiceStep } from "./steps/service-step";
import { DurationStep, type TierSelection } from "./steps/duration-step";
import { DetailsStep, type DetailsErrors } from "./steps/details-step";
import { DateTimeStep } from "./steps/datetime-step";
import { ConfirmStep } from "./steps/confirm-step";
import type { BookableService } from "@/data/services-data";
import type { DetailsState } from "@/types";
import type { BookingAction } from "./booking-state";
import type { CouponStep } from "./use-coupon-step";
import type { GiftStep } from "./use-gift-step";

/**
 * The pieces of the booking form that are not the booking form: the warning a
 * member sees before booking as a guest, the back-and-next buttons, whichever
 * step is on show, and the overlays that cover all of it.
 */
function MemberBlockerModal({ onContinue }: { onContinue: () => void }) {
  const t = useTranslations("booking.memberBlocker");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-5">
      <div className="flex w-full max-w-sm flex-col gap-4 rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-petroleum-700 text-xl">
            {t("title")}
          </h3>
          <p className="text-petroleum-400 text-sm">{t("body")}</p>
        </div>
        <div className="flex flex-col gap-2">
          <Button variant="solid" size="md" href="/sign-in" className="w-full">
            {t("signIn")}
          </Button>
          <Button
            variant="ghost"
            size="md"
            onClick={onContinue}
            className="w-full"
          >
            {t("continueAsGuest")}
          </Button>
        </div>
      </div>
    </div>
  );
}

export type BookingNavigationProps = {
  step: number;
  isLastStep: boolean;
  nextStepLabel: string | undefined;
  loading: boolean;
  checking: boolean;
  canProceed: boolean;
  /** The steps before are closed (the booking is made): no way back. */
  backHidden?: boolean;
  onBack: () => void;
  onNext: () => void;
  onConfirm: () => void;
};

export function BookingNavigation({
  step,
  isLastStep,
  nextStepLabel,
  loading,
  checking,
  canProceed,
  backHidden = false,
  onBack,
  onNext,
  onConfirm,
}: BookingNavigationProps) {
  const t = useTranslations("booking.nav");
  return (
    <StepNavigation
      step={step}
      isLastStep={isLastStep}
      loading={loading}
      checking={checking}
      canProceed={canProceed}
      backHidden={backHidden}
      onBack={onBack}
      onNext={onNext}
      onConfirm={onConfirm}
      labels={{
        back: t("back"),
        next: nextStepLabel
          ? t("nextWithLabel", { label: nextStepLabel })
          : t("nextStep"),
        checking: t("checking"),
        confirm: t("requestBooking"),
        confirming: t("submitting"),
      }}
    />
  );
}

export type BookingStepRendererProps = {
  currentStepId: string;
  selectedService: BookableService | null;
  selectedTierId: string | null;
  selectedTierLabel: string | null;
  selectedTierPrice: number | null;
  selectedTierPriceOnline: number | null;
  selectedDuration: string | null;
  selectedShownDuration?: string | null;
  staffId: string | null;
  staffName: string | null;
  onStaffLoaded: (hasStaff: boolean) => void;
  selectedDate: Date | null;
  selectedTime: string | null;
  /** This visit's draft booking, whose hour the calendar must not show as taken. */
  draftId: string | null;
  /** Whether the list for the chosen day has confirmed the chosen hour. */
  onDatetimeVerified: (verified: boolean) => void;
  details: DetailsState;
  detailErrors: DetailsErrors;
  dispatch: React.Dispatch<BookingAction>;
  onClearDetailError: (key: keyof DetailsState) => void;
  preselectedLabel?: string | null;
  /** The signed-in client already has news and offers on, by email and WhatsApp. */
  marketingOn: boolean;
  /** The coupon of the payment step; its state lives in the form (`useCouponStep`). */
  coupon: CouponStep;
  /** Its gift card, kept in the form for the same reason (`useGiftStep`). */
  gift: GiftStep;
};

export function BookingStepRenderer({
  currentStepId,
  selectedService,
  selectedTierId,
  selectedTierLabel,
  selectedTierPrice,
  selectedTierPriceOnline,
  selectedDuration,
  selectedShownDuration,
  staffId,
  staffName,
  onStaffLoaded,
  selectedDate,
  selectedTime,
  draftId,
  onDatetimeVerified,
  details,
  detailErrors,
  dispatch,
  onClearDetailError,
  preselectedLabel,
  marketingOn,
  coupon,
  gift,
}: BookingStepRendererProps) {
  return (
    <div key={currentStepId} className="animate-fade-in-up h-full">
      {currentStepId === "service" && (
        <ServiceStep
          selected={selectedService}
          onSelect={(s) => dispatch({ type: "SELECT_SERVICE", service: s })}
        />
      )}
      {currentStepId === "duration" && selectedService && (
        <DurationStep
          serviceId={selectedService.id}
          selectedTierId={selectedTierId}
          staffId={staffId}
          preselectedLabel={preselectedLabel}
          onSelect={(sel: TierSelection) =>
            dispatch({
              type: "SELECT_TIER",
              tierId: sel.tierId,
              label: sel.label,
              duration: sel.duration,
              shownDuration: sel.shownDuration,
              price: sel.price,
              priceOnline: sel.priceOnline,
            })
          }
          onStaffLoaded={onStaffLoaded}
          onSelectStaff={(person) =>
            dispatch({
              type: "SELECT_STAFF",
              staffId: person.id,
              staffName: person.name,
            })
          }
        />
      )}
      {currentStepId === "details" && (
        <DetailsStep
          details={details}
          errors={detailErrors}
          onChange={(d) => dispatch({ type: "SET_DETAILS", details: d })}
          onClearError={onClearDetailError}
          marketingOn={marketingOn}
        />
      )}
      {currentStepId === "datetime" && selectedService && (
        <DateTimeStep
          service={selectedService}
          tierId={selectedTierId}
          staffId={staffId}
          durationMinutes={
            selectedDuration
              ? parseInt(selectedDuration, 10) || undefined
              : undefined
          }
          selectedDate={selectedDate}
          selectedTime={selectedTime}
          draftId={draftId}
          onVerifiedChange={onDatetimeVerified}
          onSelectDate={(d) => dispatch({ type: "SELECT_DATE", date: d })}
          onSelectTime={(t) => dispatch({ type: "SELECT_TIME", time: t })}
        />
      )}
      {currentStepId === "confirm" && selectedService && selectedTierId && (
        <ConfirmStep
          service={selectedService}
          tierId={selectedTierId}
          tierLabel={selectedTierLabel}
          duration={selectedShownDuration ?? selectedDuration ?? ""}
          price={selectedTierPrice}
          priceOnline={selectedTierPriceOnline}
          date={selectedDate}
          time={selectedTime}
          details={details}
          staffName={staffName}
          coupon={{
            view: coupon.view,
            onApply: coupon.apply,
            onRemove: coupon.remove,
            onDismiss: coupon.dismiss,
          }}
          gift={{
            view: gift.view,
            frozen: coupon.view.frozen,
            onApply: gift.apply,
            onRemove: gift.remove,
          }}
        />
      )}
    </div>
  );
}

export type BookingModalsProps = {
  memberBlocker: boolean;
  onContinueAsGuest: () => void;
};

export function BookingModals({
  memberBlocker,
  onContinueAsGuest,
}: BookingModalsProps) {
  return memberBlocker ? (
    <MemberBlockerModal onContinue={onContinueAsGuest} />
  ) : null;
}
