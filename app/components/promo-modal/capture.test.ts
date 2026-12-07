import { describe, expect, test } from "bun:test";
import { captureFormErrors, problemOfOutcome } from "./capture";

/**
 * What the capture form decides on its own: what is wrong before anything is
 * sent, and what the visitor is told when the door did not take the address.
 * The server judges everything again; this is for the words.
 */

describe("the form before it is sent", () => {
  test("a good address and the ticked box can be sent", () => {
    expect(captureFormErrors("ana@example.com", true)).toEqual({});
    expect(captureFormErrors("  ana@example.com  ", true)).toEqual({});
  });

  test("no address, or one that cannot be one, is told on the address", () => {
    expect(captureFormErrors("", true)).toEqual({ email: "emailRequired" });
    expect(captureFormErrors("   ", true)).toEqual({ email: "emailRequired" });
    for (const bad of [
      "ana",
      "ana@",
      "@example.com",
      "ana@example",
      "a b@c.d",
    ]) {
      expect(captureFormErrors(bad, true)).toEqual({ email: "emailInvalid" });
    }
  });

  test("the box that is not ticked is told on the box: her yes is never assumed", () => {
    expect(captureFormErrors("ana@example.com", false)).toEqual({
      consent: "consentRequired",
    });
  });

  test("both problems are told at once", () => {
    expect(captureFormErrors("", false)).toEqual({
      email: "emailRequired",
      consent: "consentRequired",
    });
  });
});

describe("what the door's answer says to her", () => {
  test("ok says nothing: the thanks takes the form's place", () => {
    expect(problemOfOutcome("ok")).toBeNull();
  });

  test("too many tries and an offer that is gone have their own words", () => {
    expect(problemOfOutcome("rate_limited")).toBe("rateLimited");
    expect(problemOfOutcome("unavailable")).toBe("unavailable");
  });

  test("anything else is the generic sentence: the form already judged what it could, and the server's reasons are not hers to read", () => {
    expect(problemOfOutcome("invalid")).toBe("failed");
    expect(problemOfOutcome("failed")).toBe("failed");
  });
});
