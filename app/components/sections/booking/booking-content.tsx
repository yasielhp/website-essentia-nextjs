"use client";

import {
  useReducer,
  useEffect,
  useMemo,
  useRef,
  useState,
  Suspense,
  useCallback,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  facialTreatments,
  ivProtocols,
  manualTherapyTreatments,
} from "@/data/services-data";
import { buildSteps } from "@/utils/calendar-helpers";
import { localDateStr } from "@/utils/format";
import {
  clearStorage,
  draftEmail,
  draftToReuse,
  readStorage,
  resumableDraft,
  writeStorage,
} from "@/storage/booking-storage";
import { StepIndicator } from "./steps/step-indicator";
import { bookingDetailsSchema, parseErrors } from "@/lib/schemas";
import type { DetailsErrors } from "./steps/details-step";
import { firstInvalidFieldId } from "./steps/details-fields";
import { PaymentOverlay, type RedsysFormData } from "./steps/payment-overlay";
import { useAuth } from "@/components/auth-provider";
import { fetchOwnMarketingOn } from "@/actions/whatsapp-consent";
import { getAccessToken } from "@/lib/client-session";
import {
  BookingModals,
  BookingNavigation,
  BookingStepRenderer,
} from "./booking-parts";
import {
  DATETIME_STEP_INDEX,
  DETAILS_STEP_INDEX,
  bookingReducer,
  initState,
  offeredServices,
} from "./booking-state";
import { useServiceStates } from "@/components/service-states";
import { offeredServiceIds } from "@/lib/services/state";
import {
  confirmBooking,
  saveDatetimeStep,
  saveDetailsStep,
} from "./booking-submit";
import {
  effectsOfConfirm,
  usedCouponCode,
  type ConfirmProblem,
} from "./confirm-effects";
import { useCouponStep } from "./use-coupon-step";
import { useGiftStep } from "./use-gift-step";
import {
  clearUsedCode,
  codeFromSearch,
  rememberUsedCode,
  writeAppliedCode,
} from "@/lib/coupons/applied-code";
import { releaseAbandonedBooking } from "@/actions/booking-release";
import { resumeBooking } from "@/actions/booking-resume";
import {
  abandonedBookingFromSearch,
  withoutReturnParams,
} from "@/lib/bookings/abandoned-return";
import {
  RESUME_PARAM,
  resumeTokenFromSearch,
  withoutResumeParam,
  type ResumeResult,
} from "@/lib/bookings/resume-link";
import { resumePlan } from "./resume-plan";
import { Button } from "@components/ui/button";
import { startAgainPlan, stepsLocked } from "./booking-lock";
import { COUPON_ROW_ID } from "./steps/coupon-line";
import { BookingHelpButton } from "./help-button";

type BookingLocalState = {
  contactId: string | null;
  bookingId: string | null;
  /** When this visit's draft was started; saved with it (see `resumableDraft`). */
  draftStartedAt: number | null;
  /** The address the draft was last saved with; saved with it too. */
  draftSavedFor: string | null;
  /**
   * The address a draft FOUND IN STORAGE was made for, until this visit saves
   * it once. While it is set the draft is only reused for that address
   * (`draftToReuse`).
   */
  draftRestoredFor: string | null;
  memberBlocker: boolean;
  checking: boolean;
  /**
   * The draft is a draft no more: `promoted` when this visit confirmed it (its
   * payment may be opened again), `alreadyConfirmed` when it turned out to
   * have been confirmed elsewhere. Either way nothing more is saved in the
   * browser: there is no half-finished booking left to pick up.
   */
  settled: "promoted" | "alreadyConfirmed" | null;
  /**
   * The last step was refused because the professional's hour was taken by
   * another booking a moment ago. She is back on the calendar, with the hour
   * cleared, until she picks another.
   */
  slotTaken: boolean;
  /** With `slotTaken`: the hour was not taken but is already past. */
  hourPassed: boolean;
  /** The last step did not go on to the bank, and why, said on the page. */
  confirmProblem: ConfirmProblem | null;
};

/**
 * The link of the «payment not completed» email (`?resume=<token>`): `loading`
 * while the server is asked (the form is not shown, so nothing she does is
 * overwritten by the answer), then a notice on the step it concerns, if any.
 */
type ResumeView =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "notice"; notice: "invalid" | "hourPassed"; step: number };

const INITIAL_LOCAL_STATE: BookingLocalState = {
  contactId: null,
  bookingId: null,
  draftStartedAt: null,
  draftSavedFor: null,
  draftRestoredFor: null,
  memberBlocker: false,
  checking: false,
  settled: null,
  slotTaken: false,
  hourPassed: false,
  confirmProblem: null,
};

/**
 * A reload goes on with the draft this visit had already started, instead of
 * leaving it behind and starting another: the one left behind would go on
 * holding the hour she had picked, and she would find her own hour taken. The
 * contact is not kept: the details step she comes back to finds it again.
 */
function initLocalState(): BookingLocalState {
  const saved = resumableDraft(readStorage());
  // A draft the visit still names that is the booking she has just left at the
  // bank (`?payment=cancel&bookingId=`) is not a draft: it is the booking being
  // let go of, and it must not be written to again.
  const abandoned =
    typeof window === "undefined"
      ? null
      : abandonedBookingFromSearch(window.location.search);
  const draft =
    saved && abandoned && saved.bookingId.toLowerCase() === abandoned
      ? null
      : saved;
  return {
    ...INITIAL_LOCAL_STATE,
    bookingId: draft?.bookingId ?? null,
    draftStartedAt: draft?.startedAt ?? null,
    draftSavedFor: draft?.email ?? null,
    draftRestoredFor: draft?.email ?? null,
  };
}

/**
 * Brings the coupon row into view, as far as it takes to see it. Guarded: the
 * row may not be on the page (the step changed) and an old browser may have no
 * `scrollIntoView` with options. Smooth only for those who have not asked for
 * less motion.
 */
function showCouponRow() {
  // After the render that puts the notice there, so the row is where it will be.
  const show = () => {
    try {
      const row = document.getElementById(COUPON_ROW_ID);
      if (!row || typeof row.scrollIntoView !== "function") return;
      const calm = window.matchMedia?.(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      row.scrollIntoView({
        block: "center",
        behavior: calm ? "auto" : "smooth",
      });
    } catch {}
  };
  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(show);
  } else {
    show();
  }
}

function BookingContentInner() {
  const { user } = useAuth();
  const locale = useLocale();
  const tSteps = useTranslations("booking.steps");
  const tServiceStep = useTranslations("booking.serviceStep");
  const tConfirmStep = useTranslations("booking.confirmStep");
  const tResume = useTranslations("booking.resume");
  const tGift = useTranslations("booking.giftStep");
  const { push } = useRouter();
  const searchParams = useSearchParams();
  const get = searchParams.get.bind(searchParams);
  const slug = get("service") ?? get("wellness") ?? get("medicine");
  const treatmentId = get("treatment");
  // All three families deep-link into the form, and the tier is matched by
  // label, so these titles have to read exactly as `service_tiers.label` does.
  const preselectedLabel = treatmentId
    ? ([...manualTherapyTreatments, ...facialTreatments, ...ivProtocols].find(
        (t) => t.id === treatmentId,
      )?.title ?? null)
    : null;

  const [local, setLocal] = useState<BookingLocalState>(initLocalState);
  const [detailErrors, setDetailErrors] = useState<DetailsErrors>({});
  const [redsysForm, setRedsysForm] = useState<RedsysFormData | null>(null);
  // A session type with nobody assigned cannot be performed, so the form stops
  // at the session-type step instead of walking the visitor to an empty
  // calendar and a booking nobody can honour.
  const [tierHasStaff, setTierHasStaff] = useState(false);
  // Whether the calendar's list for the chosen day has arrived and has the
  // chosen hour. A restored booking brings a day and an hour with it, and the
  // list queues behind the consent writes of the step before, so without this
  // "next" would be open for seconds on an hour nobody has checked.
  const [datetimeVerified, setDatetimeVerified] = useState(false);
  const {
    contactId,
    bookingId,
    draftStartedAt,
    draftSavedFor,
    draftRestoredFor,
    memberBlocker,
    checking,
    settled,
    slotTaken,
    hourPassed,
    confirmProblem,
  } = local;

  // Whether a signed-in client already has news and offers on for both
  // channels, so her box shows ticked rather than asking again. A guest has
  // nothing to read, and a failed read is just "not on".
  const [marketingOn, setMarketingOn] = useState(false);
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void fetchOwnMarketingOn(getAccessToken())
      .then((on) => {
        if (!cancelled) setMarketingOn(on);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const updateLocal = useCallback((patch: Partial<BookingLocalState>) => {
    setLocal((prev) => ({ ...prev, ...patch }));
  }, []);

  // She came back from the bank without paying (`?payment=cancel&bookingId=`:
  // the checkout's cancel address, which nothing read before). That booking is
  // still waiting for its payment, holding its hour and its coupon's use, and
  // she is about to start another: it is let go of first (the server acts only
  // if this browser holds its claim and no money was paid). Once, on load, and
  // the two parameters leave the address, so a reload does not ask again. The
  // coupon she holds stays: the new attempt applies it again.
  const returnHandled = useRef(false);
  useEffect(() => {
    if (returnHandled.current) return;
    const abandoned = abandonedBookingFromSearch(window.location.search);
    if (!abandoned) return;
    returnHandled.current = true;
    window.history.replaceState(
      window.history.state,
      "",
      withoutReturnParams(
        window.location.pathname,
        window.location.search,
        window.location.hash,
      ),
    );
    // That attempt is over: the code it noted as used is not one a later
    // payment may forget on its behalf.
    clearUsedCode();
    void releaseAbandonedBooking({ bookingId: abandoned }).catch(
      () => undefined,
    );
  }, []);

  // The services that can be booked from the website today (their two
  // switches in Settings, read by the site's layout on the server). A link
  // that preselects one that is not among them preselects nothing, and a
  // visit saved with one starts again on the service step (`initState`). What
  // the form shows is not the last word: the server refuses a service that is
  // not on offer at the last step, whatever was sent.
  const serviceStates = useServiceStates();
  const offered = useMemo(
    () => offeredServiceIds(serviceStates),
    [serviceStates],
  );
  const [state, dispatch] = useReducer(
    bookingReducer,
    { slug, startStep: treatmentId ? 1 : 0, offered },
    initState,
  );
  const {
    step,
    selectedService,
    selectedTierId,
    selectedTierLabel,
    selectedTierPrice,
    selectedTierPriceOnline,
    selectedDuration,
    selectedShownDuration,
    staffId,
    staffName,
    selectedDate,
    selectedTime,
    details,
    loading,
  } = state;

  // She opened the link of the «payment not completed» email
  // (`?resume=<token>`). Once, on load: the token leaves the address (a reload
  // does not ask again), the server says what booking it names
  // (`resumeBooking`, which writes nothing), and the form is rebuilt with it
  // on the step that pays (`resumePlan`), as a NEW booking: no draft, no
  // contact of an earlier visit, so the last step writes it afresh and judges
  // the hour, the price and the coupon again. A link that does not work says
  // so, on the form she would have had without it.
  const [firstStep] = useState(step);
  const [resumeView, setResumeView] = useState<ResumeView>(() =>
    searchParams.has(RESUME_PARAM) ? { phase: "loading" } : { phase: "idle" },
  );
  const resumeHandled = useRef(false);
  useEffect(() => {
    if (resumeHandled.current) return;
    resumeHandled.current = true;
    const { pathname, search, hash } = window.location;
    if (!new URLSearchParams(search).has(RESUME_PARAM)) return;
    window.history.replaceState(
      window.history.state,
      "",
      withoutResumeParam(pathname, search, hash),
    );
    const token = resumeTokenFromSearch(search);
    const asked: Promise<ResumeResult> = token
      ? resumeBooking({ token }).catch(() => ({ ok: false }) as const)
      : Promise.resolve({ ok: false });
    void asked.then((answer) => {
      // Only into a service the form offers: a booking of one that can no
      // longer be booked from the website is not brought back to the step
      // that pays (the server refuses it too; this is the form's own check).
      const plan = resumePlan(answer, offeredServices(offered));
      if (plan.kind === "invalid") {
        setResumeView({ phase: "notice", notice: "invalid", step: firstStep });
        return;
      }
      // The payment step reads the coupon from where a typed code waits, and
      // judges it again; the code an earlier trip to the bank noted as used is
      // that attempt's, which is over.
      if (plan.couponCode) writeAppliedCode(plan.couponCode);
      clearUsedCode();
      setLocal(INITIAL_LOCAL_STATE);
      dispatch({ type: "RESUME", state: plan.state });
      setResumeView(
        plan.landing === "datetime"
          ? { phase: "notice", notice: "hourPassed", step: plan.state.step }
          : { phase: "idle" },
      );
    });
  }, [firstStep, offered]);

  useEffect(() => {
    // Once the booking is made there is nothing half-finished to keep, and
    // what was cleared then must not be written back by a later change.
    if (settled) return;
    writeStorage({
      step,
      serviceId: selectedService?.id ?? null,
      selectedTierId,
      selectedTierLabel,
      selectedTierPrice,
      selectedTierPriceOnline,
      selectedDuration,
      selectedShownDuration,
      staffId,
      staffName,
      selectedDate: selectedDate?.toISOString() ?? null,
      selectedTime,
      details,
      draft:
        bookingId && draftStartedAt && draftSavedFor
          ? { bookingId, startedAt: draftStartedAt, email: draftSavedFor }
          : null,
    });
  }, [
    step,
    selectedService,
    selectedTierId,
    selectedTierLabel,
    selectedTierPrice,
    selectedTierPriceOnline,
    selectedDuration,
    selectedShownDuration,
    staffId,
    staffName,
    selectedDate,
    selectedTime,
    details,
    bookingId,
    draftStartedAt,
    draftSavedFor,
    settled,
  ]);

  const rawSteps = buildSteps();
  const activeSteps = rawSteps.map((s) => ({
    ...s,
    label: tSteps(
      s.id as "service" | "duration" | "datetime" | "details" | "confirm",
    ),
  }));
  const currentStepId = activeSteps[step]?.id ?? "service";
  const isLastStep = step === activeSteps.length - 1;
  const nextStepLabel = activeSteps[step + 1]?.label;

  // The coupon of the payment step. Its state lives here, not in the step: the
  // button to the bank (below) and the confirmation both depend on it, and the
  // step is gone from the page when she goes back. `bookingPending`: this
  // visit's booking already waits for its payment, so changing the coupon
  // changes the booking (`setBookingCoupon`); before that it is only the form's.
  const coupon = useCouponStep({
    active: currentStepId === "confirm",
    serviceId: selectedService?.id ?? "",
    tierId: selectedTierId ?? "",
    email: details.email,
    bookingId,
    bookingPending: settled === "promoted" && !!bookingId,
    // The confirmation is in flight: the coupon is not to be changed now.
    frozen: loading,
    urlCode: codeFromSearch(searchParams),
    // The booking is no longer hers to change: stop believing it waits for its
    // payment, so the next press asks the server what it is.
    onBookingNotOpen: () => updateLocal({ settled: null }),
  });

  const gift = useGiftStep({
    active: currentStepId === "confirm",
    tierId: selectedTierId,
  });
  const byGift = gift.view.line === "applied";

  // The booking is made and waits for its payment: the steps before are no
  // longer hers to change (the next press pays THAT booking), so Back is closed
  // and what is offered is a new booking, which lets go of this one first.
  const locked = stepsLocked(settled);
  const [restarting, setRestarting] = useState(false);
  const startAgain = async () => {
    if (restarting) return;
    setRestarting(true);
    const { releaseBookingId } = startAgainPlan({ settled, bookingId });
    if (releaseBookingId) {
      await releaseAbandonedBooking({ bookingId: releaseBookingId }).catch(
        () => undefined,
      );
    }
    clearStorage();
    clearUsedCode();
    window.location.assign(window.location.pathname);
  };

  const canProceed: Record<string, boolean> = {
    service: !!selectedService,
    // Which person is optional — the centre can allocate one — but somebody
    // has to be able to perform the treatment.
    duration: !!selectedTierId && tierHasStaff,
    // Always open: a greyed-out button cannot say what is missing. Pressing it
    // checks the fields, writes each error under its own and takes the focus to
    // the first one (`handleNextFromDetails`).
    details: true,
    datetime: !!(selectedDate && selectedTime) && datetimeVerified,
    confirm: !!(selectedDate && selectedTime),
  };

  /** Everything the writes need, gathered once from the form's own state. */
  const draft = {
    service: selectedService,
    tierId: selectedTierId,
    tierLabel: selectedTierLabel,
    tierPrice: selectedTierPrice,
    tierPriceOnline: selectedTierPriceOnline,
    duration: selectedDuration,
    staffId,
    date: selectedDate,
    time: selectedTime,
    details,
  };

  // The field the focus is owed to. It is paid after the render, once the
  // messages are on the page (so a screen reader that lands on the field finds
  // the reason it is described by) and, when the errors send her back from the
  // confirmation, once the details step is there to be focused.
  const focusOwed = useRef<string | null>(null);
  useEffect(() => {
    const id = focusOwed.current;
    if (!id) return;
    const field = document.getElementById(id);
    if (!field) return;
    focusOwed.current = null;
    field.focus();
  }, [detailErrors, currentStepId]);

  /** Writes each error under its field and sends the focus to the first one. */
  const showDetailErrors = (errs: DetailsErrors) => {
    focusOwed.current = firstInvalidFieldId(errs);
    setDetailErrors(errs);
  };

  const handleNextFromDetails = async ({ asGuest = false } = {}) => {
    const errs = parseErrors(bookingDetailsSchema, details);
    if (Object.keys(errs).length > 0) {
      showDetailErrors(errs);
      return;
    }
    setDetailErrors({});
    updateLocal({ checking: true });

    // The draft this save goes into: the one this visit started, or the one
    // found in storage if it was made for this same address. Somebody else at
    // the same device gets a draft of her own.
    const reusedId = draftToReuse({
      bookingId,
      restoredFor: draftRestoredFor,
      email: details.email,
    });

    const result = await saveDetailsStep({
      user: user ? { id: user.id, email: user.email } : null,
      locale,
      draft,
      contactId,
      bookingId: reusedId,
      asGuest,
    });

    if (result.kind === "member") {
      updateLocal({ checking: false, memberBlocker: true });
      return;
    }

    updateLocal({
      checking: false,
      contactId: result.contactId,
      bookingId: result.bookingId,
      // The same draft keeps the moment it was started; a new one starts now.
      draftStartedAt: !result.bookingId
        ? null
        : result.bookingId === bookingId && draftStartedAt
          ? draftStartedAt
          : Date.now(),
      draftSavedFor: result.bookingId ? draftEmail(details.email) : null,
      // Saved once in this visit, it is this visit's from here on.
      draftRestoredFor: null,
    });
    dispatch({ type: "SET_STEP", step: step + 1 });
  };

  const handleNextFromDatetime = async () => {
    await saveDatetimeStep(bookingId, selectedDate, selectedTime);
    dispatch({ type: "SET_STEP", step: step + 1 });
  };

  // One confirmation at a time. The button is disabled while it works, but
  // that is state, and two clicks can land before it is drawn: the second
  // would find the booking the first has just confirmed, and be told it "was
  // already confirmed" on top of the payment the first one opens.
  const confirming = useRef(false);

  const handleConfirm = async () => {
    if (!selectedService || !selectedTierId) return;
    if (confirming.current) return;
    // A question about the coupon is in flight: the code she would send is not
    // the one on screen yet. The button is off for this; a press that got in
    // anyway is not taken.
    if (coupon.view.busy || gift.view.line === "checking") return;
    confirming.current = true;
    dispatch({ type: "CONFIRM_START" });
    updateLocal({ slotTaken: false, hourPassed: false, confirmProblem: null });

    // The coupon whose answer is on screen, with the total shown: the checkout
    // is told to expect exactly that. None when she holds none, it failed or
    // she removed it.
    const couponInPlay =
      !byGift && coupon.view.codeToSend && coupon.view.chargeCents !== null
        ? {
            code: coupon.view.codeToSend,
            beaten: coupon.view.beaten,
            chargeCents: coupon.view.chargeCents,
          }
        : null;

    // The service in the page's language: `selectedService.title` is the
    // English name the database stores, and the pages below print what they
    // are handed.
    const serviceLabel = tServiceStep(`services.${selectedService.id}.title`);

    let result: Awaited<ReturnType<typeof confirmBooking>>;
    try {
      result = await confirmBooking({
        draft,
        contactId,
        bookingId,
        promotedHere: settled === "promoted",
        paymentDescription: serviceLabel,
        // Only a coupon whose answer is on screen: none when she removed it or
        // it failed.
        coupon: couponInPlay,
        giftCode: byGift ? gift.view.code : null,
        // A booking written afresh has an id the form has never seen.
        onBookingMade: (madeId) => updateLocal({ bookingId: madeId }),
      });
    } finally {
      confirming.current = false;
      dispatch({ type: "CONFIRM_SUCCESS" });
    }

    // What to do with the answer is decided in `effectsOfConfirm` (and held by
    // its tests): what is wiped from the browser, what the form believes about
    // the booking, where she goes. In particular an answer that made NO booking
    // (a refused coupon, a failure) leaves her saved visit alone.
    const fx = effectsOfConfirm(result, {
      couponInPlay: couponInPlay !== null,
    });
    if (fx.clearVisit) clearStorage();
    updateLocal({
      ...(fx.settled === "unchanged"
        ? {}
        : { settled: fx.settled === "reset" ? null : fx.settled }),
      ...(fx.bookingId ? { bookingId: fx.bookingId } : {}),
      ...(fx.slotTaken ? { slotTaken: true, hourPassed: fx.hourPassed } : {}),
      ...(fx.problem ? { confirmProblem: fx.problem } : {}),
    });
    if (fx.coupon.kind === "refused") {
      coupon.refuse(fx.coupon.reason, {
        nothingCharged: fx.coupon.nothingCharged,
        bookingId: fx.bookingId,
      });
    } else if (fx.coupon.kind === "recheck") {
      coupon.recheck({ bookingId: fx.bookingId });
    }

    if (result.kind === "giftRefused") gift.refuse(result.reason);
    if (result.kind === "giftPaid") gift.spent();

    // The coupon applied when she pressed the button is the one this booking
    // takes to the bank: noted, so the confirmation page forgets THAT one only.
    const used = usedCouponCode(coupon.view, fx.next);
    if (used) rememberUsedCode(used);
    // The notice about the coupon is inside the summary, above; the button she
    // pressed is below it.
    if (fx.scrollToCoupon) showCouponRow();

    const { next } = fx;
    switch (next.to) {
      // Nothing was written: her details are not in order, the terms box most
      // of all. Back to the details step, with each error under its field.
      case "details":
        showDetailErrors(next.errors);
        dispatch({ type: "SET_STEP", step: DETAILS_STEP_INDEX });
        return;

      // The hour went to another booking while she was confirming: nothing was
      // charged and her draft is still hers. Back to the calendar, with that
      // hour cleared and the reason on the page, to pick another.
      case "datetime":
        dispatch({ type: "SELECT_TIME", time: "" });
        dispatch({ type: "SET_STEP", step: DATETIME_STEP_INDEX });
        return;

      // She stays on this step, told why, and may press again.
      case "stay":
        return;

      case "redsys":
        setRedsysForm(next.formData);
        return;

      case "giftPaid":
        push(
          `/booking/confirmation?paid=gift&service=${encodeURIComponent(serviceLabel)}` +
            (selectedDate
              ? `&date=${encodeURIComponent(localDateStr(selectedDate))}`
              : "") +
            (selectedTime ? `&time=${encodeURIComponent(selectedTime)}` : ""),
        );
        return;

      // Paid already (another tab, the back button after paying): the page that
      // says so, with the booking, and no new charge.
      case "alreadyPaid":
        push(
          `/booking/confirmation?already=paid&service=${encodeURIComponent(serviceLabel)}` +
            (selectedDate
              ? `&date=${encodeURIComponent(localDateStr(selectedDate))}`
              : "") +
            (selectedTime ? `&time=${encodeURIComponent(selectedTime)}` : ""),
        );
        return;

      // The payment could not be opened; the booking stands and is chased.
      case "unpaid":
        push(
          `/booking/requested?service=${encodeURIComponent(serviceLabel)}&payment=unpaid`,
        );
        return;
    }
  };

  if (resumeView.phase === "loading") {
    return (
      <div className="flex flex-col gap-4">
        <p
          role="status"
          className="bg-sand-100 text-petroleum-600 rounded-xl px-4 py-3 text-sm"
        >
          {tResume("loading")}
        </p>
        <BookingHelpButton stepId={currentStepId} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <StepIndicator current={step} steps={activeSteps} />

      {/* The steps before the last one show prices: she knows it is counted. */}
      {gift.held && currentStepId !== "confirm" && (
        <p
          role="status"
          className="bg-sand-100 text-petroleum-600 rounded-xl px-4 py-3 text-sm"
        >
          {tGift("held")}
        </p>
      )}

      <BookingStepRenderer
        currentStepId={currentStepId}
        selectedService={selectedService}
        selectedTierId={selectedTierId}
        selectedTierPrice={selectedTierPrice}
        selectedTierPriceOnline={selectedTierPriceOnline}
        selectedDuration={selectedDuration}
        selectedShownDuration={selectedShownDuration}
        staffId={staffId}
        staffName={staffName}
        onStaffLoaded={setTierHasStaff}
        selectedDate={selectedDate}
        selectedTime={selectedTime}
        draftId={bookingId}
        onDatetimeVerified={setDatetimeVerified}
        details={details}
        detailErrors={detailErrors}
        dispatch={dispatch}
        onClearDetailError={(key) =>
          setDetailErrors((prev) => ({ ...prev, [key]: undefined }))
        }
        preselectedLabel={preselectedLabel}
        selectedTierLabel={selectedTierLabel}
        marketingOn={Boolean(user) && marketingOn}
        coupon={coupon}
        gift={gift}
      />

      {resumeView.phase === "notice" &&
        resumeView.step === step &&
        (resumeView.notice === "invalid" || !selectedTime) && (
          <p
            role="alert"
            className="rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600"
          >
            {tResume(resumeView.notice)}
          </p>
        )}

      {slotTaken && currentStepId === "datetime" && !selectedTime && (
        <p
          role="alert"
          className="rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600"
        >
          {hourPassed ? tResume("hourPassed") : tConfirmStep("slotTaken")}
        </p>
      )}

      {confirmProblem && currentStepId === "confirm" && (
        <p
          role="alert"
          className="rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600"
        >
          {confirmProblem === "busy"
            ? tConfirmStep("tooManyAttempts")
            : confirmProblem === "priceChanged"
              ? tConfirmStep("priceChanged")
              : confirmProblem === "paymentTryAgain"
                ? tConfirmStep("paymentTryAgain")
                : confirmProblem === "couponNotApplied"
                  ? tConfirmStep("couponNotApplied")
                  : confirmProblem === "giftNotApplied"
                    ? tConfirmStep("giftNotApplied")
                    : tConfirmStep("confirmFailed")}
        </p>
      )}

      {settled === "alreadyConfirmed" && (
        <p
          role="alert"
          className="rounded-xl bg-red-100 px-4 py-3 text-sm text-red-600"
        >
          {tConfirmStep("alreadyConfirmed")}
        </p>
      )}

      {locked && currentStepId === "confirm" && (
        <div
          role="status"
          className="bg-sand-100 text-petroleum-600 flex flex-col gap-3 rounded-xl px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <p>{tConfirmStep("alreadyMade")}</p>
          <Button
            variant="outline"
            size="md"
            onClick={() => void startAgain()}
            disabled={restarting || loading}
            className="shrink-0"
          >
            {tConfirmStep("startAgain")}
          </Button>
        </div>
      )}

      <BookingNavigation
        step={step}
        backHidden={locked}
        isLastStep={isLastStep}
        nextStepLabel={nextStepLabel}
        loading={loading}
        // On the date step, an hour that is chosen but not yet confirmed by
        // the list reads "checking", the same word the details step uses
        // while it saves, instead of a button greyed out without a reason.
        checking={
          checking ||
          (currentStepId === "datetime" &&
            !!(selectedDate && selectedTime) &&
            !datetimeVerified) ||
          // The payment step is asking the server about a coupon: the button
          // to the bank waits for the answer (the next server action queues
          // behind the check for up to three seconds, and the code it would
          // send is not the one on screen yet).
          (currentStepId === "confirm" &&
            (coupon.view.busy || gift.view.line === "checking"))
        }
        canProceed={!!canProceed[currentStepId]}
        onBack={() => dispatch({ type: "SET_STEP", step: step - 1 })}
        onNext={
          currentStepId === "details"
            ? () => void handleNextFromDetails()
            : currentStepId === "datetime"
              ? () => void handleNextFromDatetime()
              : () => dispatch({ type: "SET_STEP", step: step + 1 })
        }
        onConfirm={() => void handleConfirm()}
      />

      <BookingModals
        memberBlocker={memberBlocker}
        // The same save as any other guest, minus the question she has just
        // answered. Only moving her on, as this once did, left her booking with
        // no contact, no draft and no consent, and dropped her "news and
        // offers" tick.
        onContinueAsGuest={() => {
          updateLocal({ memberBlocker: false });
          void handleNextFromDetails({ asGuest: true });
        }}
      />

      {redsysForm && (
        <PaymentOverlay
          formData={redsysForm}
          onClose={() => setRedsysForm(null)}
        />
      )}

      {/* Out of the flow (fixed, bottom right) and over nothing the form
          decides: it only says which step she is on. */}
      <BookingHelpButton stepId={currentStepId} />
    </div>
  );
}

export function BookingContent() {
  return (
    <Suspense>
      <BookingContentInner />
    </Suspense>
  );
}
