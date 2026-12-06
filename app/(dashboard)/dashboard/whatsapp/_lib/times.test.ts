import { describe, expect, test } from "bun:test";
import { canaryDay, clockOf, dayHeading, listTime } from "./times";

const ES = { today: "Hoy", yesterday: "Ayer" };
const EN = { today: "Today", yesterday: "Yesterday" };

describe("the Canary day", () => {
  test("is the wall clock of Atlantic/Canary, not UTC: late evening in summer is already tomorrow's UTC date", () => {
    // 23:30 in the Canaries in July (UTC+1) is 22:30 UTC: the same day.
    expect(canaryDay("2026-07-10T22:30:00Z")).toBe("2026-07-10");
    // 00:30 in the Canaries on the 11th is 23:30 UTC on the 10th.
    expect(canaryDay("2026-07-10T23:30:00Z")).toBe("2026-07-11");
    // In winter the Canaries are on UTC.
    expect(canaryDay("2026-12-10T23:30:00Z")).toBe("2026-12-10");
  });

  test("an instant that is not one has no day", () => {
    expect(canaryDay("nope")).toBeNull();
    expect(canaryDay(Number.NaN)).toBeNull();
  });
});

describe("the clock", () => {
  test("is the Canary wall clock, 24 hours", () => {
    expect(clockOf("2026-07-10T09:05:00Z", "es")).toBe("10:05");
    expect(clockOf("2026-12-10T09:05:00Z", "en")).toBe("09:05");
    expect(clockOf("nope", "es")).toBe("");
  });
});

describe("the time of a row of the list", () => {
  const now = Date.parse("2026-12-10T15:00:00Z");

  test("today is the clock, yesterday is a word, older is a date", () => {
    expect(listTime("2026-12-10T08:15:00Z", now, "es", ES)).toBe("08:15");
    expect(listTime("2026-12-09T20:00:00Z", now, "es", ES)).toBe("Ayer");
    expect(listTime("2026-12-09T20:00:00Z", now, "en", EN)).toBe("Yesterday");
    expect(listTime("2026-12-03T20:00:00Z", now, "es", ES)).toMatch(/3/);
    expect(listTime("2026-12-03T20:00:00Z", now, "es", ES)).not.toMatch(/2026/);
  });

  test("a message of another year says the year", () => {
    expect(listTime("2025-12-03T20:00:00Z", now, "es", ES)).toMatch(/2025/);
  });

  test("what is today and what is yesterday follows the Canary midnight", () => {
    // 00:10 in the Canaries in summer is 23:10 UTC of the day before.
    const summer = Date.parse("2026-07-11T10:00:00Z");
    expect(listTime("2026-07-10T23:10:00Z", summer, "es", ES)).toBe("00:10");
    expect(listTime("2026-07-10T22:50:00Z", summer, "es", ES)).toBe("Ayer");
  });

  test("nothing, or nonsense, is empty", () => {
    expect(listTime(null, now, "es", ES)).toBe("");
    expect(listTime("", now, "es", ES)).toBe("");
    expect(listTime("nope", now, "es", ES)).toBe("");
  });
});

describe("the heading of a day in the thread", () => {
  const now = Date.parse("2026-12-10T15:00:00Z");

  test("Today, Yesterday, then the date in words", () => {
    expect(dayHeading("2026-12-10T08:15:00Z", now, "es", ES)).toBe("Hoy");
    expect(dayHeading("2026-12-09T08:15:00Z", now, "en", EN)).toBe("Yesterday");
    const older = dayHeading("2026-12-03T08:15:00Z", now, "es", ES);
    expect(older.toLowerCase()).toContain("diciembre");
    expect(older).not.toMatch(/2026/);
    expect(dayHeading("2025-12-03T08:15:00Z", now, "es", ES)).toMatch(/2025/);
    expect(dayHeading("nope", now, "es", ES)).toBe("");
  });
});
