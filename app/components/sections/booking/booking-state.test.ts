import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { bookableServices } from "@/data/services-data";
import {
  initState,
  bookingReducer,
  offeredServices,
  restoredMoment,
} from "./booking-state";

/**
 * How an abandoned booking comes back. The required box of the details step IS
 * the acceptance of the Terms and the consent to the booking notices, and it is
 * never restored ticked (`readStorage`). So a booking that was left beyond that
 * step cannot come back beyond it: it would go on to the payment with the box
 * unticked and nothing asking for it again.
 */

const store = new Map<string, string>();
const realStorage = (globalThis as { localStorage?: Storage }).localStorage;

Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  },
});

afterAll(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: realStorage,
  });
});

beforeEach(() => store.clear());

const DETAILS = {
  firstName: "Ana",
  lastName: "García",
  email: "ana@example.com",
  phone: "600000000",
  consent: true,
  newsletter: true,
  notes: "Primera visita",
};

const save = (step: number) =>
  store.set(
    "essentia_booking:v1",
    JSON.stringify({
      step,
      serviceId: "manual-therapies",
      selectedTierId: "tier-1",
      selectedTierLabel: "Drenaje",
      selectedTierPrice: 60,
      selectedTierPriceOnline: 55,
      selectedDuration: "60 min",
      selectedDate: "2099-08-20T00:00:00.000Z",
      selectedTime: "10:30",
      staffId: "s-1",
      staffName: "Marta",
      details: DETAILS,
    }),
  );

// service 0, session type 1, details 2, date and time 3, confirm 4
const DETAILS_STEP = 2;

describe("initState: resuming a booking", () => {
  test("one left on the date or the confirm step comes back on the details step", () => {
    for (const left of [3, 4]) {
      save(left);
      expect(initState({ slug: null, startStep: 0 }).step).toBe(DETAILS_STEP);
    }
  });

  test("with everything she had chosen and typed, and the two boxes unticked", () => {
    save(4);
    const state = initState({ slug: null, startStep: 0 });
    expect(state.selectedService?.id).toBe("manual-therapies");
    expect(state.selectedTierId).toBe("tier-1");
    expect(state.selectedTime).toBe("10:30");
    expect(state.selectedDate?.toISOString()).toBe("2099-08-20T00:00:00.000Z");
    expect(state.staffName).toBe("Marta");
    expect(state.details).toEqual({
      ...DETAILS,
      consent: false,
      newsletter: false,
    });
  });

  test("one left on the details step or before it comes back where it was", () => {
    for (const left of [0, 1, 2]) {
      save(left);
      expect(initState({ slug: null, startStep: 0 }).step).toBe(left);
    }
  });

  test("nothing saved starts at the beginning", () => {
    expect(initState({ slug: null, startStep: 0 }).step).toBe(0);
  });

  test("a link to a service starts where the link says, whatever was saved", () => {
    save(4);
    const state = initState({ slug: "manual-therapies", startStep: 1 });
    expect(state.step).toBe(1);
    expect(state.details.consent).toBe(false);
  });
});

describe("the services the form offers (their two switches in Settings)", () => {
  const ALL = bookableServices.map((s) => s.id);
  const WITHOUT_MANUAL = ALL.filter((id) => id !== "manual-therapies");

  test("with no list handed in, every service the site books; with one, only those, in the site's order", () => {
    expect(offeredServices()).toEqual(bookableServices);
    expect(offeredServices(ALL)).toEqual(bookableServices);
    expect(offeredServices(WITHOUT_MANUAL).map((s) => s.id)).toEqual(
      WITHOUT_MANUAL,
    );
    expect(offeredServices([])).toEqual([]);
    expect(offeredServices(["red-light-therapy", "made-up"])).toEqual([]);
  });

  test("a link that preselects a service that is on offer starts where the link says, as before", () => {
    const state = initState({
      slug: "manual-therapies",
      startStep: 1,
      offered: ALL,
    });
    expect(state.step).toBe(1);
    expect(state.selectedService?.id).toBe("manual-therapies");
  });

  test("a link that preselects one that is NOT on offer preselects nothing: she starts on the service step", () => {
    // `?service=manual-therapies&treatment=espira` asks for the second step.
    for (const startStep of [0, 1]) {
      const state = initState({
        slug: "manual-therapies",
        startStep,
        offered: WITHOUT_MANUAL,
      });
      expect(state.step).toBe(0);
      expect(state.selectedService).toBeNull();
      expect(state.selectedTierId).toBeNull();
    }
  });

  test("so does a link to a service the site does not book at all", () => {
    const state = initState({ slug: "made-up", startStep: 1, offered: ALL });
    expect(state.step).toBe(0);
    expect(state.selectedService).toBeNull();
  });

  test("a visit saved with a service that is no longer on offer starts again on the service step, with her details kept and nothing else of it", () => {
    for (const left of [1, 2, 3, 4]) {
      save(left);
      const state = initState({
        slug: null,
        startStep: 0,
        offered: WITHOUT_MANUAL,
      });
      expect(state.step).toBe(0);
      expect(state.selectedService).toBeNull();
      expect(state.selectedTierId).toBeNull();
      expect(state.selectedTierLabel).toBeNull();
      expect(state.selectedTierPrice).toBeNull();
      expect(state.selectedDuration).toBeNull();
      expect(state.staffId).toBeNull();
      expect(state.selectedDate).toBeNull();
      expect(state.selectedTime).toBeNull();
      // Typed once, kept; the two boxes are never restored ticked.
      expect(state.details).toEqual({
        ...DETAILS,
        consent: false,
        newsletter: false,
      });
    }
  });

  test("a visit saved with a service that IS on offer comes back as it always did", () => {
    save(2);
    const state = initState({ slug: null, startStep: 0, offered: ALL });
    expect(state.step).toBe(DETAILS_STEP);
    expect(state.selectedService?.id).toBe("manual-therapies");
    expect(state.selectedTierId).toBe("tier-1");
  });

  test("with nothing on offer there is nothing to start with", () => {
    save(4);
    const state = initState({ slug: null, startStep: 0, offered: [] });
    expect(state.step).toBe(0);
    expect(state.selectedService).toBeNull();
  });
});

describe("restoredMoment: a saved visit's day and hour", () => {
  const NOW = Date.parse("2026-12-06T15:03:00Z");
  const day = (y: number, m: number, d: number) =>
    new Date(y, m - 1, d).toISOString();

  test("a day and hour already gone are dropped, both (seen: a visit from September)", () => {
    expect(restoredMoment(day(2026, 9, 10), "10:15", NOW)).toEqual({
      date: null,
      time: null,
    });
  });

  test("an hour earlier today is dropped; a later one today is kept", () => {
    expect(restoredMoment(day(2026, 12, 6), "10:15", NOW).date).toBeNull();
    const later = restoredMoment(day(2026, 12, 6), "18:00", NOW);
    expect(later.time).toBe("18:00");
    expect(later.date).not.toBeNull();
  });

  test("a day with no hour is kept until it ends", () => {
    expect(restoredMoment(day(2026, 12, 6), null, NOW).date).not.toBeNull();
    expect(restoredMoment(day(2026, 12, 5), null, NOW).date).toBeNull();
  });

  test("a future day and hour come back as they were", () => {
    const back = restoredMoment(day(2026, 12, 20), "11:00", NOW);
    expect(back.time).toBe("11:00");
    expect(back.date?.getDate()).toBe(20);
  });

  test("nothing, or something that is not a date, is nothing", () => {
    expect(restoredMoment(null, "10:00", NOW)).toEqual({
      date: null,
      time: null,
    });
    expect(restoredMoment("not a date", "10:00", NOW)).toEqual({
      date: null,
      time: null,
    });
  });
});

describe("a session type that advertises another length", () => {
  const select = (shownDuration?: string) =>
    ({
      type: "SELECT_TIER",
      tierId: "tier-1",
      label: "Essentia Signature",
      duration: "150 min",
      ...(shownDuration ? { shownDuration } : {}),
      price: 350,
      priceOnline: 350,
    }) as const;

  test("the free hours keep the reserved length; the summary has the advertised one, and loses it with the next choice", () => {
    const start = initState({ slug: null, startStep: 0 });
    const chosen = bookingReducer(start, select("120 min"));
    expect(chosen.selectedDuration).toBe("150 min");
    expect(chosen.selectedShownDuration).toBe("120 min");
    expect(bookingReducer(chosen, select()).selectedShownDuration).toBeNull();
  });
});
