import { describe, expect, test } from "bun:test";
import {
  canaryDay,
  inSnowSeason,
  SNOW_SEASON,
  SNOW_TIME_ZONE,
  snowWanted,
} from "./season";

/** When it snows: every year from 20 December to 6 January, and never under reduced motion. */

describe("the snow's season", () => {
  test("from 20 December to 6 January, Reyes, both days included, by the calendar in Tenerife", () => {
    expect(SNOW_SEASON).toEqual({
      from: { month: 12, day: 20 },
      until: { month: 1, day: 6 },
    });
    expect(SNOW_TIME_ZONE).toBe("Atlantic/Canary");
    // The Canaries are on UTC+0 in winter: midnight there is midnight UTC.
    expect(inSnowSeason(new Date("2026-12-19T23:59:59Z"))).toBe(false);
    expect(inSnowSeason(new Date("2026-12-20T00:00:00Z"))).toBe(true);
    expect(inSnowSeason(new Date("2026-12-24T21:00:00Z"))).toBe(true);
    expect(inSnowSeason(new Date("2026-12-31T23:59:59Z"))).toBe(true);
    expect(inSnowSeason(new Date("2027-01-01T00:00:00Z"))).toBe(true);
    expect(inSnowSeason(new Date("2027-01-06T23:59:59Z"))).toBe(true);
    expect(inSnowSeason(new Date("2027-01-07T00:00:00Z"))).toBe(false);
  });

  test("it comes back on its own every winter and is gone the rest of the year", () => {
    for (const year of [2027, 2028, 2031, 2040]) {
      expect(inSnowSeason(new Date(`${year}-12-19T12:00:00Z`))).toBe(false);
      expect(inSnowSeason(new Date(`${year}-12-20T12:00:00Z`))).toBe(true);
      expect(inSnowSeason(new Date(`${year + 1}-01-06T12:00:00Z`))).toBe(true);
      expect(inSnowSeason(new Date(`${year + 1}-01-07T12:00:00Z`))).toBe(false);
    }
    for (const day of [
      "2027-02-14",
      "2027-06-21",
      "2027-08-15",
      "2027-11-30",
    ]) {
      expect(inSnowSeason(new Date(`${day}T12:00:00Z`))).toBe(false);
    }
  });

  test("the day is Tenerife's, not the visitor's clock: late on 19 December in New York is already the 20th there", () => {
    // 23:30 in New York on the 19th is 04:30 on the 20th in Tenerife.
    expect(canaryDay(new Date("2027-12-20T04:30:00Z"))).toEqual({
      month: 12,
      day: 20,
    });
    // A summer date, on summer time (UTC+1): 23:30 UTC is already the next day.
    expect(canaryDay(new Date("2027-07-14T23:30:00Z"))).toEqual({
      month: 7,
      day: 15,
    });
  });

  test("a season inside one year works too, and a date that cannot be read is no snow", () => {
    const july = { from: { month: 7, day: 1 }, until: { month: 7, day: 31 } };
    expect(inSnowSeason(new Date("2027-07-10T12:00:00Z"), july)).toBe(true);
    expect(inSnowSeason(new Date("2027-08-01T12:00:00Z"), july)).toBe(false);
    expect(inSnowSeason(new Date("2027-06-30T12:00:00Z"), july)).toBe(false);
    expect(inSnowSeason(new Date(Number.NaN))).toBe(false);
    expect(canaryDay(new Date(Number.NaN))).toBeNull();
  });

  test("reduced motion means no snow, even in season", () => {
    const now = new Date("2026-12-24T12:00:00Z");
    expect(snowWanted({ now, reducedMotion: false })).toBe(true);
    expect(snowWanted({ now, reducedMotion: true })).toBe(false);
    expect(
      snowWanted({
        now: new Date("2027-02-01T00:00:00Z"),
        reducedMotion: false,
      }),
    ).toBe(false);
  });
});
