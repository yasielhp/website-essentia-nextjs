import type { DetailsState } from "@/types";
import { readStorage } from "@/storage/booking-storage";
import { bookableServices, type BookableService } from "@/data/services-data";
import { buildSteps } from "@/utils/calendar-helpers";
import { localDateStr } from "@/utils/format";
import { sessionStartsAt } from "@/lib/bookings/cancellation-window";

/**
 * A booking as the public form fills it in, and how it starts.
 *
 * Its own file so the step renderer and the navigation can read the shape
 * without importing the screen that arranges them.
 */
const EMPTY_DETAILS: DetailsState = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  consent: false,
  newsletter: false,
  notes: "",
};

export type BookingState = {
  step: number;
  selectedService: BookableService | null;
  selectedTierId: string | null;
  selectedTierLabel: string | null;
  selectedTierPrice: number | null;
  /** The same session type's online price, when it differs. */
  selectedTierPriceOnline: number | null;
  /** The RESERVED length (`"150 min"`): the free hours are asked with it. */
  selectedDuration: string | null;
  /** The advertised one, only when it differs: what the summary shows. */
  selectedShownDuration?: string | null;
  staffId: string | null;
  staffName: string | null;
  selectedDate: Date | null;
  selectedTime: string | null;
  details: DetailsState;
  submitted: boolean;
  loading: boolean;
};

/**
 * Everything the form holds about the booking itself, set at once: a booking
 * picked up again from the «payment not completed» email (`resumePlan`).
 */
export type ResumedFormState = Omit<BookingState, "submitted" | "loading">;

export type BookingAction =
  | { type: "SELECT_SERVICE"; service: BookableService | null }
  | {
      type: "SELECT_TIER";
      priceOnline: number | null;
      tierId: string;
      label: string | null;
      duration: string | null;
      shownDuration?: string;
      price: number | null;
    }
  | { type: "SELECT_STAFF"; staffId: string; staffName: string }
  | { type: "SELECT_DATE"; date: Date | null }
  | { type: "SELECT_TIME"; time: string }
  | { type: "SET_STEP"; step: number }
  | { type: "SET_DETAILS"; details: DetailsState }
  | { type: "CONFIRM_START" }
  | { type: "CONFIRM_SUCCESS" }
  | { type: "RESUME"; state: ResumedFormState };

export function bookingReducer(
  state: BookingState,
  action: BookingAction,
): BookingState {
  switch (action.type) {
    case "SELECT_SERVICE":
      return {
        ...state,
        selectedService: action.service,
        selectedTierId: null,
        selectedTierPrice: null,
        selectedTierPriceOnline: null,
        selectedDuration: null,
        selectedShownDuration: null,
        staffId: null,
        staffName: null,
      };
    case "SELECT_TIER":
      return {
        ...state,
        selectedTierId: action.tierId,
        selectedTierLabel: action.label,
        selectedTierPrice: action.price,
        selectedTierPriceOnline: action.priceOnline,
        selectedDuration: action.duration,
        selectedShownDuration: action.shownDuration ?? null,
        // Assignments are per session type, so a different tier can mean a
        // different set of people: whoever was picked may not be among them.
        ...(action.tierId !== state.selectedTierId
          ? { staffId: null, staffName: null }
          : {}),
      };
    case "SELECT_STAFF":
      return { ...state, staffId: action.staffId, staffName: action.staffName };
    case "SELECT_DATE":
      return { ...state, selectedDate: action.date };
    case "SELECT_TIME":
      return { ...state, selectedTime: action.time };
    case "SET_STEP":
      return { ...state, step: action.step };
    case "SET_DETAILS":
      return { ...state, details: action.details };
    case "CONFIRM_START":
      return { ...state, loading: true };
    case "CONFIRM_SUCCESS":
      return { ...state, loading: false };
    case "RESUME":
      return { ...state, ...action.state, submitted: false, loading: false };
  }
}

/** Where the details step sits among the steps of the form. */
export const DETAILS_STEP_INDEX = buildSteps().findIndex(
  (s) => s.id === "details",
);

/** Where the calendar sits: an hour taken at the last step sends her back here. */
export const DATETIME_STEP_INDEX = buildSteps().findIndex(
  (s) => s.id === "datetime",
);

/** The last step, the one that pays: where a resumed booking lands. */
export const CONFIRM_STEP_INDEX = buildSteps().findIndex(
  (s) => s.id === "confirm",
);

/**
 * The step an abandoned booking comes back on.
 *
 * Never beyond the details step. Its required box IS the acceptance of the
 * Terms and the consent to the booking notices, and it is not restored ticked
 * (`readStorage`): a booking that came back on the calendar or on the
 * confirmation would go on to the payment with that box unticked and nothing
 * asking for it again. She returns to her details, all of them as she left
 * them, ticks the box and goes on.
 */
export function resumeStep(savedStep: number | undefined): number {
  return Math.min(savedStep ?? 0, DETAILS_STEP_INDEX);
}

/**
 * The day and hour a saved visit comes back with, or neither.
 *
 * A visit kept in the browser can be days old: a day and hour that are
 * already gone (on the Canary clock) are dropped, and she picks them again on
 * the calendar, with everything else as she left it. Without a time, the day
 * is kept until it ends. Kept, a past day went on to the last step, which the
 * server refuses (seen 2026-12-06: a visit from September).
 */
export function restoredMoment(
  savedDate: string | null | undefined,
  savedTime: string | null | undefined,
  now: number = Date.now(),
): { date: Date | null; time: string | null } {
  if (!savedDate) return { date: null, time: null };
  const date = new Date(savedDate);
  if (Number.isNaN(date.getTime())) return { date: null, time: null };
  const time = savedTime ?? null;
  const startsAt = sessionStartsAt(localDateStr(date), time ?? "23:59");
  if (!startsAt || startsAt.getTime() <= now) return { date: null, time: null };
  return { date, time };
}

/**
 * The services the form lists: the ones that can be booked from the website
 * today (`offered`, the ids from the two switches each service has in
 * Settings, read by the site's layout on the server). With no list handed in,
 * every service the site books.
 */
export function offeredServices(
  offered?: readonly string[],
): BookableService[] {
  return offered === undefined
    ? bookableServices
    : bookableServices.filter((service) => offered.includes(service.id));
}

export type InitArg = {
  slug: string | null;
  startStep: number;
  /** The ids of the services on offer (`offeredServices`); all when left out. */
  offered?: readonly string[];
};

export function initState({ slug, startStep, offered }: InitArg): BookingState {
  const saved = readStorage();
  const services = offeredServices(offered);
  if (slug) {
    // A link that names a service the form does not offer (switched off in
    // Settings, or no service at all) preselects nothing: she starts on the
    // service step, whatever step the link asked for.
    const service = services.find((s) => s.id === slug) ?? null;
    return {
      step: service ? startStep : 0,
      selectedService: service,
      selectedTierId: null,
      selectedTierLabel: null,
      selectedTierPrice: null,
      selectedTierPriceOnline: null,
      selectedDuration: null,
      selectedShownDuration: null,
      staffId: null,
      staffName: null,
      selectedDate: null,
      selectedTime: null,
      details: saved.details ?? EMPTY_DETAILS,
      submitted: false,
      loading: false,
    };
  }
  const service = saved.serviceId
    ? (services.find((s) => s.id === saved.serviceId) ?? null)
    : null;
  // The service of the visit she left can no longer be booked from the
  // website: what she had chosen of it (the session type, the professional,
  // the day) goes with it, and she starts by choosing a service. Her details
  // stay as she left them.
  if (saved.serviceId && !service) {
    return {
      step: 0,
      selectedService: null,
      selectedTierId: null,
      selectedTierLabel: null,
      selectedTierPrice: null,
      selectedTierPriceOnline: null,
      selectedDuration: null,
      selectedShownDuration: null,
      staffId: null,
      staffName: null,
      selectedDate: null,
      selectedTime: null,
      details: saved.details ?? EMPTY_DETAILS,
      submitted: false,
      loading: false,
    };
  }
  const moment = restoredMoment(saved.selectedDate, saved.selectedTime);
  return {
    step: resumeStep(saved.step),
    selectedService: service,
    selectedTierId: saved.selectedTierId ?? null,
    selectedTierLabel:
      (saved as { selectedTierLabel?: string | null }).selectedTierLabel ??
      null,
    selectedTierPrice: saved.selectedTierPrice ?? null,
    selectedTierPriceOnline: saved.selectedTierPriceOnline ?? null,
    selectedDuration: saved.selectedDuration ?? null,
    selectedShownDuration: saved.selectedShownDuration ?? null,
    staffId: saved.staffId ?? null,
    staffName: saved.staffName ?? null,
    selectedDate: moment.date,
    selectedTime: moment.time,
    details: saved.details ?? EMPTY_DETAILS,
    submitted: false,
    loading: false,
  };
}
