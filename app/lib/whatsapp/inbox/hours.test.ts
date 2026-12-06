import { describe, expect, test } from "bun:test";
import { OPENING_HOURS } from "@/constants/contact";
import { canaryMinutesOfDay, isCentreOpen } from "@/lib/whatsapp/inbox/hours";

const at = (iso: string) => new Date(iso);

describe("the published hours", () => {
  test("are the ones the confirmed decision names: 08:00 to 17:00", () => {
    expect(OPENING_HOURS).toEqual({ opens: "08:00", closes: "17:00" });
  });
});

describe("isCentreOpen, in winter (the Canaries are on UTC)", () => {
  test("opens at 08:00 and closes at 17:00, the closing minute already closed", () => {
    expect(isCentreOpen(at("2026-12-07T07:59:00Z"))).toBe(false);
    expect(isCentreOpen(at("2026-12-07T08:00:00Z"))).toBe(true);
    expect(isCentreOpen(at("2026-12-07T12:00:00Z"))).toBe(true);
    expect(isCentreOpen(at("2026-12-07T16:59:59Z"))).toBe(true);
    expect(isCentreOpen(at("2026-12-07T17:00:00Z"))).toBe(false);
  });

  test("is closed in the night, midnight included", () => {
    expect(isCentreOpen(at("2026-12-07T00:00:00Z"))).toBe(false);
    expect(isCentreOpen(at("2026-12-07T03:30:00Z"))).toBe(false);
    expect(isCentreOpen(at("2026-12-07T23:59:00Z"))).toBe(false);
  });

  test("is the same every day of the week", () => {
    // 2026-12-05 is a Saturday, 2026-12-06 a Sunday.
    expect(isCentreOpen(at("2026-12-05T10:00:00Z"))).toBe(true);
    expect(isCentreOpen(at("2026-12-06T10:00:00Z"))).toBe(true);
  });
});

describe("isCentreOpen, in summer (the Canaries are an hour ahead of UTC)", () => {
  test("reads the Canary wall clock, not the server's UTC one", () => {
    // 07:00 UTC is 08:00 in the Canaries: open, though the UTC clock says 07.
    expect(isCentreOpen(at("2026-07-15T06:59:00Z"))).toBe(false);
    expect(isCentreOpen(at("2026-07-15T07:00:00Z"))).toBe(true);
    // 16:30 UTC is 17:30 in the Canaries: closed, though the UTC clock says 16.
    expect(isCentreOpen(at("2026-07-15T15:59:00Z"))).toBe(true);
    expect(isCentreOpen(at("2026-07-15T16:00:00Z"))).toBe(false);
    expect(isCentreOpen(at("2026-07-15T16:30:00Z"))).toBe(false);
  });
});

describe("isCentreOpen, on the days the clocks change", () => {
  test("spring forward, Sunday 29 March 2026 (01:00 UTC)", () => {
    expect(isCentreOpen(at("2026-03-29T06:59:00Z"))).toBe(false);
    expect(isCentreOpen(at("2026-03-29T07:00:00Z"))).toBe(true);
    expect(isCentreOpen(at("2026-03-29T16:00:00Z"))).toBe(false);
    // The day before, still winter time.
    expect(isCentreOpen(at("2026-03-28T07:59:00Z"))).toBe(false);
    expect(isCentreOpen(at("2026-03-28T08:00:00Z"))).toBe(true);
  });

  test("fall back, Sunday 25 October 2026 (01:00 UTC)", () => {
    expect(isCentreOpen(at("2026-10-25T07:59:00Z"))).toBe(false);
    expect(isCentreOpen(at("2026-10-25T08:00:00Z"))).toBe(true);
    expect(isCentreOpen(at("2026-10-25T16:59:00Z"))).toBe(true);
    expect(isCentreOpen(at("2026-10-25T17:00:00Z"))).toBe(false);
    // The day before, still summer time.
    expect(isCentreOpen(at("2026-10-24T06:59:00Z"))).toBe(false);
    expect(isCentreOpen(at("2026-10-24T07:00:00Z"))).toBe(true);
  });
});

describe("canaryMinutesOfDay", () => {
  test("is minutes since midnight on the Canary clock, midnight being 0 and not 24", () => {
    expect(canaryMinutesOfDay(at("2026-12-07T00:00:00Z"))).toBe(0);
    expect(canaryMinutesOfDay(at("2026-12-07T08:05:00Z"))).toBe(8 * 60 + 5);
    expect(canaryMinutesOfDay(at("2026-07-14T23:30:00Z"))).toBe(30);
    expect(canaryMinutesOfDay(at("2026-07-15T22:59:00Z"))).toBe(23 * 60 + 59);
  });

  test("takes milliseconds too, and nothing for an invalid instant", () => {
    expect(canaryMinutesOfDay(Date.parse("2026-12-07T09:00:00Z"))).toBe(540);
    expect(canaryMinutesOfDay(NaN)).toBeNull();
    expect(canaryMinutesOfDay(new Date("nope"))).toBeNull();
  });
});

describe("isCentreOpen with other hours", () => {
  const winter = at("2026-12-07T12:00:00Z");

  test("takes the hours as a parameter", () => {
    expect(isCentreOpen(winter, { opens: "13:00", closes: "18:00" })).toBe(
      false,
    );
    expect(isCentreOpen(winter, { opens: "11:30", closes: "12:01" })).toBe(
      true,
    );
    expect(isCentreOpen(winter, { opens: "9:00", closes: "12:00" })).toBe(
      false,
    );
  });

  test("hours that run past midnight", () => {
    const night = { opens: "22:00", closes: "06:00" };
    expect(isCentreOpen(at("2026-12-07T23:00:00Z"), night)).toBe(true);
    expect(isCentreOpen(at("2026-12-07T05:59:00Z"), night)).toBe(true);
    expect(isCentreOpen(at("2026-12-07T06:00:00Z"), night)).toBe(false);
    expect(isCentreOpen(winter, night)).toBe(false);
  });

  test("hours that are not hours, or that never differ, are closed: nobody is emailed out of hours", () => {
    for (const hours of [
      { opens: "", closes: "17:00" },
      { opens: "08:00", closes: "late" },
      { opens: "25:00", closes: "17:00" },
      { opens: "08:60", closes: "17:00" },
      { opens: "08:00", closes: "08:00" },
    ]) {
      expect(isCentreOpen(winter, hours)).toBe(false);
    }
    expect(isCentreOpen(NaN)).toBe(false);
  });
});
