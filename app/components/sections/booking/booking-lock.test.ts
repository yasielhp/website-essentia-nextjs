import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import es from "../../../../messages/es/booking.json";
import en from "../../../../messages/en/booking.json";
import { startAgainPlan, stepsLocked } from "./booking-lock";

describe("once the booking is made, the steps before are closed", () => {
  test("only a booking that waits for its payment closes them", () => {
    expect(stepsLocked("promoted")).toBe(true);
    expect(stepsLocked(null)).toBe(false);
    // Confirmed elsewhere: no payment can be opened from here, nothing to pay wrongly.
    expect(stepsLocked("alreadyConfirmed")).toBe(false);
  });

  test("starting again lets go of the booking she made, and of no other", () => {
    expect(startAgainPlan({ settled: "promoted", bookingId: "b-1" })).toEqual({
      releaseBookingId: "b-1",
    });
    for (const settled of [null, "alreadyConfirmed"] as const) {
      expect(startAgainPlan({ settled, bookingId: "b-1" })).toEqual({
        releaseBookingId: null,
      });
    }
    expect(startAgainPlan({ settled: "promoted", bookingId: null })).toEqual({
      releaseBookingId: null,
    });
  });
});

describe("the form applies it", () => {
  const CONTENT = readFileSync(
    join(import.meta.dir, "booking-content.tsx"),
    "utf8",
  );
  const PARTS = readFileSync(
    join(import.meta.dir, "booking-parts.tsx"),
    "utf8",
  );
  const NAV = readFileSync(
    join(import.meta.dir, "..", "..", "ui", "step-navigation.tsx"),
    "utf8",
  );

  test("Back is not drawn while the steps are closed, and the closed state is the decision's", () => {
    expect(CONTENT).toMatch(/const locked = stepsLocked\(settled\);/);
    expect(CONTENT).toMatch(/backHidden=\{locked\}/);
    expect(PARTS).toMatch(/backHidden=\{backHidden\}/);
    expect(NAV).toMatch(/step > 0 && !backHidden/);
  });

  test("the note and the way out are shown on the payment step while closed, as a status line", () => {
    expect(CONTENT).toMatch(/locked && currentStepId === "confirm"/);
    expect(CONTENT).toContain('tConfirmStep("alreadyMade")');
    expect(CONTENT).toContain('tConfirmStep("startAgain")');
  });

  test("starting again lets go of the booking first, empties the visit, and reloads the form clean", () => {
    const start = CONTENT.indexOf("const startAgain = async");
    const body = CONTENT.slice(start, CONTENT.indexOf("\n  };\n", start));
    expect(body).toContain("startAgainPlan(");
    expect(body).toContain("releaseAbandonedBooking(");
    expect(body.indexOf("releaseAbandonedBooking(")).toBeLessThan(
      body.indexOf("clearStorage()"),
    );
    expect(body).toContain("clearUsedCode()");
    expect(body).toMatch(
      /window\.location\.assign\(window\.location\.pathname\)/,
    );
    // The coupon she holds is hers to keep for the new booking.
    expect(body).not.toContain("clearAppliedCode");
  });
});

describe("its words", () => {
  test("the note and the action, in both languages", () => {
    expect(es.confirmStep.alreadyMade).toBe(
      "Esta reserva ya está hecha: para cambiarla, empieza una nueva.",
    );
    expect(es.confirmStep.startAgain).toBe("Empezar de nuevo");
    expect(en.confirmStep.alreadyMade).toBe(
      "This booking is already made: to change it, start a new one.",
    );
    expect(en.confirmStep.startAgain).toBe("Start again");
  });
});
