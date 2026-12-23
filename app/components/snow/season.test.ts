import { describe, expect, test } from "bun:test";
import { inSnowSeason, SNOW_FROM, SNOW_UNTIL, snowWanted } from "./season";

/** When it snows: between the two dates, and never under reduced motion. */

describe("the snow's season", () => {
  test("from 20 December 2026 up to the end of 6 January 2027, Reyes, in Tenerife", () => {
    expect(SNOW_FROM).toBe("2026-12-20T00:00:00+00:00");
    expect(SNOW_UNTIL).toBe("2027-01-07T00:00:00+00:00");
    expect(inSnowSeason(new Date("2026-12-19T23:59:59Z"))).toBe(false);
    expect(inSnowSeason(new Date("2026-12-20T00:00:00Z"))).toBe(true);
    expect(inSnowSeason(new Date("2026-12-24T21:00:00Z"))).toBe(true);
    // The Canaries are on UTC+0 in winter: midnight there is midnight UTC.
    expect(inSnowSeason(new Date("2027-01-06T23:59:59Z"))).toBe(true);
    expect(inSnowSeason(new Date("2027-01-07T00:00:00Z"))).toBe(false);
  });

  test("other dates can be handed in, and a date that cannot be read is no snow", () => {
    const now = new Date("2027-12-10T12:00:00Z");
    expect(
      inSnowSeason(now, "2027-12-01T00:00:00Z", "2028-01-07T00:00:00Z"),
    ).toBe(true);
    expect(inSnowSeason(now, "nonsense", "2028-01-07T00:00:00Z")).toBe(false);
    expect(inSnowSeason(new Date(Number.NaN))).toBe(false);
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
