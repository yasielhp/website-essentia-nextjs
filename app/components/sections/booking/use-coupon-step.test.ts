import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The hook that wires the coupon to the form is thin on purpose: what the step
 * decides is in the reducer and its tests (`app/lib/coupons/step-*.test.ts`),
 * and the sequence of asking and answering is run against the real reducer in
 * `step-run.test.ts`. What is left, and read from the source here, is the
 * wiring: when it asks, what it asks with, what it keeps in the browser.
 */
const HOOK = readFileSync(join(import.meta.dir, "use-coupon-step.ts"), "utf8");
const CONTENT = readFileSync(
  join(import.meta.dir, "booking-content.tsx"),
  "utf8",
);

describe("when the step asks", () => {
  test("only while the payment step is on screen: the key is null otherwise, so nothing is asked and an address being corrected spends no attempt", () => {
    expect(HOOK).toMatch(/const key = active \? inputsKey\(inputs\) : null;/);
    expect(CONTENT).toMatch(/active: currentStepId === "confirm"/);
  });

  test("it syncs on the key and nothing else, reading the browser's code only when the step is on screen", () => {
    expect(HOOK).toMatch(/if \(key\) \{\s*stored = readAppliedCode\(\)/);
    expect(HOOK).toMatch(/dispatch\(\{ type: "SYNC", key, stored \}\)/);
    expect(HOOK).toMatch(/\}, \[key\]\);/);
  });

  test("the question is started by `launchDue`, with the two real server actions, and there is no cancellation of its own", () => {
    expect(HOOK).toContain("launchDue({");
    expect(HOOK).toContain("deps: { previewCoupon, setBookingCoupon }");
    const code = HOOK.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/cancelled|AbortController|clearTimeout/);
  });

  test("it sends the booking's id from the form, and the address from the form's details", () => {
    expect(CONTENT).toMatch(/email: details\.email,\s*bookingId,/);
  });
});

describe("what the browser keeps", () => {
  test("a coupon link is written at once; the rest follows what the server confirmed", () => {
    expect(HOOK).toMatch(/writeAppliedCode\(urlCode\);/);
    expect(HOOK).toContain("persistOf(");
    expect(HOOK).toMatch(/persist\?\.kind === "write"/);
    expect(HOOK).toMatch(/persist\?\.kind === "clear"/);
  });

  test("a link's code also travels in memory, once: a browser that will not keep it (a private window) does not lose it, and a coupon she removes does not come back", () => {
    expect(HOOK).toMatch(/linked\.current = urlCode;/);
    expect(HOOK).toMatch(/stored = readAppliedCode\(\) \?\? linked\.current;/);
    // Taken by the first question and not offered again.
    expect(HOOK).toMatch(/linked\.current = null;/);
    expect(HOOK.indexOf("stored = readAppliedCode()")).toBeLessThan(
      HOOK.indexOf("linked.current = null;"),
    );
  });

  test("the form reads the link from the page's own search params", () => {
    expect(CONTENT).toMatch(/urlCode: codeFromSearch\(searchParams\)/);
  });
});

describe("a booking that waits for its payment", () => {
  test("changing the coupon goes through the booking only when the form holds one that waits", () => {
    expect(CONTENT).toMatch(
      /bookingPending: settled === "promoted" && !!bookingId/,
    );
  });

  test("a booking that is no longer hers to change stops being believed in", () => {
    expect(CONTENT).toMatch(
      /onBookingNotOpen: \(\) => updateLocal\(\{ settled: null \}\)/,
    );
  });
});

describe("the hook is safe for the browser's side", () => {
  test("it reaches the server only through the two actions, and brings no table, function or admin client", () => {
    expect(HOOK).toContain('from "@/actions/booking-coupon"');
    expect(HOOK).toContain('from "@/actions/coupon-preview"');
    expect(HOOK).not.toMatch(/\.from\(|\.rpc\(|insforge/);
  });
});
