import { describe, expect, test } from "bun:test";
import { bookableServices } from "@/data/services-data";
import type { ResumedBooking } from "@/lib/bookings/resume-link";
import { bookingDetailsSchema, parseErrors } from "@/lib/schemas";
import { localDateStr } from "@/utils/format";
import {
  CONFIRM_STEP_INDEX,
  DATETIME_STEP_INDEX,
  bookingReducer,
  initState,
} from "./booking-state";
import { resumePlan } from "./resume-plan";

const SERVICE = bookableServices[0]!;

const booking = (over: Partial<ResumedBooking> = {}): ResumedBooking => ({
  serviceId: SERVICE.id,
  tierId: "11111111-1111-4111-8111-111111111111",
  tierLabel: "Sesión individual",
  duration: "60 min",
  price: 80,
  priceOnline: 72,
  staffId: "33333333-3333-4333-8333-333333333333",
  staffName: "Marta",
  date: "2099-08-20",
  time: "10:30",
  hourPassed: false,
  firstName: "Ana",
  lastName: "García",
  email: "ana@example.com",
  phone: "+34600000000",
  notes: "Rodilla izquierda",
  couponCode: null,
  ...over,
});

describe("a link that works", () => {
  test("rebuilds the form on the step that pays, with every value of the booking", () => {
    const plan = resumePlan({ ok: true, booking: booking() });
    expect(plan.kind).toBe("resume");
    if (plan.kind !== "resume") return;
    expect(plan.landing).toBe("confirm");
    expect(plan.state.step).toBe(CONFIRM_STEP_INDEX);
    expect(plan.state).toMatchObject({
      selectedService: SERVICE,
      selectedTierId: "11111111-1111-4111-8111-111111111111",
      selectedTierLabel: "Sesión individual",
      selectedTierPrice: 80,
      selectedTierPriceOnline: 72,
      selectedDuration: "60 min",
      staffId: "33333333-3333-4333-8333-333333333333",
      staffName: "Marta",
      selectedTime: "10:30",
    });
    // The day as the form holds one: its own local midnight.
    expect(localDateStr(plan.state.selectedDate!)).toBe("2099-08-20");
    expect(plan.state.details).toMatchObject({
      firstName: "Ana",
      lastName: "García",
      email: "ana@example.com",
      phone: "+34600000000",
      notes: "Rodilla izquierda",
    });
  });

  test("the Terms box comes back ticked (she ticked it for this booking, and the link went to her address); news and offers never do", () => {
    const plan = resumePlan({ ok: true, booking: booking() });
    if (plan.kind !== "resume") throw new Error("expected a plan");
    expect(plan.state.details.consent).toBe(true);
    expect(plan.state.details.newsletter).toBe(false);
    // So the last step's own check of her details lets her through.
    expect(parseErrors(bookingDetailsSchema, plan.state.details)).toEqual({});
  });

  test("the coupon the booking carried comes back as its code, for the payment step to judge again", () => {
    const withCoupon = resumePlan({
      ok: true,
      booking: booking({ couponCode: "bienvenida10" }),
    });
    expect(withCoupon.kind === "resume" && withCoupon.couponCode).toBe(
      "BIENVENIDA10",
    );
    for (const couponCode of [null, "", "no es un código", "<b>"]) {
      const plan = resumePlan({ ok: true, booking: booking({ couponCode }) });
      expect(plan.kind === "resume" && plan.couponCode).toBeNull();
    }
  });

  test("an hour already past lands on the calendar, day and hour cleared, everything else kept", () => {
    const plan = resumePlan({
      ok: true,
      booking: booking({ hourPassed: true }),
    });
    if (plan.kind !== "resume") throw new Error("expected a plan");
    expect(plan.landing).toBe("datetime");
    expect(plan.state.step).toBe(DATETIME_STEP_INDEX);
    expect(plan.state.selectedDate).toBeNull();
    expect(plan.state.selectedTime).toBeNull();
    expect(plan.state.selectedTierId).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
    expect(plan.state.details.email).toBe("ana@example.com");
  });

  test("the reducer takes it whole, over whatever the form held", () => {
    const plan = resumePlan({ ok: true, booking: booking() });
    if (plan.kind !== "resume") throw new Error("expected a plan");
    const before = {
      ...initState({ slug: null, startStep: 0 }),
      loading: true,
    };
    const after = bookingReducer(before, { type: "RESUME", state: plan.state });
    expect(after).toEqual({ ...plan.state, submitted: false, loading: false });
  });
});

describe("a booking of a service that can no longer be booked from the website", () => {
  // The form hands in the services on offer (`offeredServices`, from the two
  // switches each service has in Settings). The server refuses such a booking
  // itself (`resume-booking.test.ts`); this is the form's own check.
  const others = bookableServices.filter((s) => s.id !== SERVICE.id);

  test("is not brought back to the step that pays: the link is invalid", () => {
    expect(resumePlan({ ok: true, booking: booking() }, others)).toEqual({
      kind: "invalid",
    });
    // Not even to the calendar, when its hour has passed.
    expect(
      resumePlan({ ok: true, booking: booking({ hourPassed: true }) }, others),
    ).toEqual({ kind: "invalid" });
    expect(resumePlan({ ok: true, booking: booking() }, [])).toEqual({
      kind: "invalid",
    });
  });

  test("so she lands on the service step: the form she falls back to has no service chosen, and nothing to pay", () => {
    // An invalid link leaves the form as it would be without it. The link
    // carries no `?service=`, and a visit saved with a service that is not on
    // offer is dropped (`booking-state.test.ts`), so that form starts by
    // asking which service.
    const offered = others.map((s) => s.id);
    expect(resumePlan({ ok: true, booking: booking() }, others).kind).toBe(
      "invalid",
    );
    const fallback = initState({ slug: null, startStep: 0, offered });
    expect(fallback.step).toBe(0);
    expect(fallback.step).not.toBe(CONFIRM_STEP_INDEX);
    expect(fallback.selectedService).toBeNull();
    expect(fallback.selectedTierId).toBeNull();
  });

  test("one of a service that IS on offer comes back as ever, also when another service is off", () => {
    const plan = resumePlan({ ok: true, booking: booking() }, [SERVICE]);
    expect(plan.kind).toBe("resume");
    if (plan.kind !== "resume") return;
    expect(plan.state.step).toBe(CONFIRM_STEP_INDEX);
    expect(plan.state.selectedService).toEqual(SERVICE);
  });
});

describe("a link that does not work", () => {
  test("any refusal of the server, or no answer, is the same: invalid", () => {
    for (const answer of [{ ok: false } as const, null, undefined]) {
      expect(resumePlan(answer)).toEqual({ kind: "invalid" });
    }
  });

  test("an answer the form cannot rebuild from is invalid too: a service it does not offer, no session type, a day or an hour that is not one", () => {
    for (const over of [
      { serviceId: "no-such-service" },
      { tierId: "" },
      { date: "2099-02-31" },
      { date: "20/08/2099" },
      { time: "25:00" },
      { time: "10:30:00" },
    ]) {
      expect({
        over,
        plan: resumePlan({ ok: true, booking: booking(over) }),
      }).toEqual({ over, plan: { kind: "invalid" } });
    }
  });
});
