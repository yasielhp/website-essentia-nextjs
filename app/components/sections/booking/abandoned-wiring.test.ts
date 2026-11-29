import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The form's side of a return from the bank without paying. What is decided
 * (is this a return, which booking, the address without the parameters) is
 * `app/lib/bookings/abandoned-return.ts` and is tested there; what the server
 * does is `release-abandoned.test.ts`. What is left, and read from the source
 * here, is the wiring.
 */
const CONTENT = readFileSync(
  join(import.meta.dir, "booking-content.tsx"),
  "utf8",
);
const start = CONTENT.indexOf("const returnHandled = useRef(false);");
const EFFECT = CONTENT.slice(start, CONTENT.indexOf("}, []);", start));

describe("on load, a return from the bank releases the booking left there", () => {
  test("it reads the address once, and asks the server to let go of THAT booking", () => {
    expect(EFFECT).toMatch(/if \(returnHandled\.current\) return;/);
    expect(EFFECT).toContain(
      "abandonedBookingFromSearch(window.location.search)",
    );
    expect(EFFECT).toMatch(/returnHandled\.current = true;/);
    expect(EFFECT).toMatch(
      /releaseAbandonedBooking\(\{ bookingId: abandoned \}\)/,
    );
    // A failed call (the transport) is "nothing was released", never a crash.
    expect(EFFECT).toMatch(/\.catch\(\s*\(\) => undefined/);
  });

  test("the two parameters leave the address at once, before the server is asked, keeping the others", () => {
    expect(EFFECT).toContain("window.history.replaceState(");
    expect(EFFECT).toContain("withoutReturnParams(");
    for (const part of [
      "window.location.pathname",
      "window.location.search",
      "window.location.hash",
    ]) {
      expect(EFFECT).toContain(part);
    }
    expect(EFFECT.indexOf("replaceState(")).toBeLessThan(
      EFFECT.indexOf("releaseAbandonedBooking("),
    );
  });

  test("the code that attempt noted as used is forgotten, and the coupon she holds is NOT: the new attempt applies it again", () => {
    expect(EFFECT).toContain("clearUsedCode()");
    expect(EFFECT).not.toMatch(/clearAppliedCode|clearStorage/);
  });

  test("a draft the visit still names that is the booking just left is not reused", () => {
    const init = CONTENT.slice(
      CONTENT.indexOf("function initLocalState()"),
      CONTENT.indexOf("function showCouponRow()"),
    );
    expect(init).toContain(
      "abandonedBookingFromSearch(window.location.search)",
    );
    expect(init).toMatch(/saved\.bookingId\.toLowerCase\(\) === abandoned/);
    expect(init).toMatch(/\? null/);
  });

  test("it is the server's action the form calls: no table and no key of the browser's", () => {
    expect(CONTENT).toContain('from "@/actions/booking-release"');
    expect(CONTENT).not.toMatch(/\.from\(|\.rpc\(|@\/lib\/insforge["']/);
  });
});
