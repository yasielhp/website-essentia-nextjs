import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "../../../../messages/en/booking.json";
import es from "../../../../messages/es/booking.json";

/**
 * The form's side of the link of the «payment not completed» email. What is
 * decided (the token's shape, the address without it, what the answer becomes)
 * is `app/lib/bookings/resume-link.ts` and `resume-plan.ts`, tested there;
 * what the server does is `resume-booking.test.ts`. What is left, and read
 * from the source here, is the wiring.
 */
const CONTENT = readFileSync(
  join(import.meta.dir, "booking-content.tsx"),
  "utf8",
);
const start = CONTENT.indexOf("const resumeHandled = useRef(false);");
const EFFECT = CONTENT.slice(start, CONTENT.indexOf("}, [firstStep]);", start));

describe("on load, the link of the email rebuilds the booking", () => {
  test("it is read once, and the token leaves the address before the server is asked", () => {
    expect(start).toBeGreaterThan(0);
    expect(EFFECT).toMatch(/if \(resumeHandled\.current\) return;/);
    expect(EFFECT).toMatch(/resumeHandled\.current = true;/);
    expect(EFFECT).toContain("window.history.replaceState(");
    expect(EFFECT).toContain("withoutResumeParam(pathname, search, hash)");
    expect(EFFECT.indexOf("replaceState(")).toBeLessThan(
      EFFECT.indexOf("resumeBooking("),
    );
  });

  test("the server's action is what it asks, with the token alone; a failed call is a link that does not work", () => {
    expect(EFFECT).toContain("resumeBooking({ token })");
    expect(EFFECT).toMatch(/\.catch\(\(\) => \(\{ ok: false \}\) as const\)/);
    expect(CONTENT).toContain('from "@/actions/booking-resume"');
    expect(CONTENT).not.toMatch(/\.from\(|\.rpc\(|@\/lib\/insforge["']/);
  });

  test("a booking that comes back is a NEW one: no draft, no contact of before; its coupon is kept where the payment step reads it", () => {
    expect(EFFECT).toContain("resumePlan(answer)");
    expect(EFFECT).toContain("setLocal(INITIAL_LOCAL_STATE)");
    expect(EFFECT).toContain('dispatch({ type: "RESUME", state: plan.state })');
    expect(EFFECT).toContain("writeAppliedCode(plan.couponCode)");
    expect(EFFECT).toContain("clearUsedCode()");
    expect(EFFECT.indexOf("writeAppliedCode(")).toBeLessThan(
      EFFECT.indexOf('type: "RESUME"'),
    );
  });

  test("while the server is asked the form is not shown, so nothing she does is overwritten", () => {
    expect(CONTENT).toMatch(
      /if \(resumeView\.phase === "loading"\) \{\s*return \(/,
    );
  });
});

describe("its words", () => {
  test("Spanish and English, the same keys, the notice the owner asked for", () => {
    expect(Object.keys(es.resume).sort()).toEqual(
      Object.keys(en.resume).sort(),
    );
    expect(Object.keys(es.resume).sort()).toEqual([
      "hourPassed",
      "invalid",
      "loading",
    ]);
    expect(es.resume.invalid).toBe(
      "Este enlace ya no es válido. Puedes hacer tu reserva de nuevo.",
    );
    expect(en.resume.invalid).toBe(
      "This link is no longer valid. You can make your booking again.",
    );
  });
});
