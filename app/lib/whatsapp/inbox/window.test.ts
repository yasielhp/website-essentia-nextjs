import { describe, expect, test } from "bun:test";
import {
  WINDOW_MS,
  replyWindow,
  windowRemainingParts,
} from "@/lib/whatsapp/inbox/window";

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const HOUR = 3_600_000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe("replyWindow", () => {
  test("is open for the 24 hours after her last message, and says how long is left", () => {
    expect(replyWindow(ago(0), NOW)).toEqual({
      open: true,
      remainingMs: 24 * HOUR,
    });
    expect(replyWindow(ago(HOUR), NOW)).toEqual({
      open: true,
      remainingMs: 23 * HOUR,
    });
    expect(replyWindow(ago(24 * HOUR - 1), NOW)).toEqual({
      open: true,
      remainingMs: 1,
    });
  });

  test("closes at exactly 24 hours: open always means something is left", () => {
    expect(replyWindow(ago(24 * HOUR), NOW)).toEqual({
      open: false,
      remainingMs: 0,
    });
    expect(replyWindow(ago(24 * HOUR + 1), NOW)).toEqual({
      open: false,
      remainingMs: 0,
    });
    expect(replyWindow(ago(30 * 24 * HOUR), NOW).open).toBe(false);
  });

  test("a message dated in the future cannot stretch it past 24 hours", () => {
    expect(replyWindow(ago(-5 * HOUR), NOW)).toEqual({
      open: true,
      remainingMs: WINDOW_MS,
    });
  });

  test("is closed when she never wrote or the instant cannot be read", () => {
    for (const last of [null, undefined, "", "not a date", NaN, Infinity]) {
      expect(replyWindow(last, NOW)).toEqual({ open: false, remainingMs: 0 });
    }
    expect(replyWindow(ago(HOUR), NaN)).toEqual({
      open: false,
      remainingMs: 0,
    });
  });

  test("takes an ISO string, a Date or milliseconds, for the last message and for now", () => {
    const last = NOW - 2 * HOUR;
    const expected = { open: true, remainingMs: 22 * HOUR };
    expect(replyWindow(new Date(last).toISOString(), NOW)).toEqual(expected);
    expect(replyWindow(new Date(last), new Date(NOW))).toEqual(expected);
    expect(replyWindow(last, NOW)).toEqual(expected);
  });

  test("a timestamp with an offset is the same instant as its UTC form", () => {
    // 13:00 in Madrid in winter is 12:00 UTC.
    expect(replyWindow("2026-12-07T13:00:00+01:00", NOW)).toEqual({
      open: true,
      remainingMs: 24 * HOUR,
    });
  });
});

describe("windowRemainingParts", () => {
  test("splits into hours and minutes, rounding a started minute up", () => {
    expect(windowRemainingParts(24 * HOUR)).toEqual({ hours: 24, minutes: 0 });
    expect(windowRemainingParts(3 * HOUR + 20 * 60_000)).toEqual({
      hours: 3,
      minutes: 20,
    });
    expect(windowRemainingParts(61_000)).toEqual({ hours: 0, minutes: 2 });
  });

  test("an open window never reads 0 h 0 min", () => {
    for (const ms of [1, 500, 59_999]) {
      expect(windowRemainingParts(ms)).toEqual({ hours: 0, minutes: 1 });
    }
  });

  test("nothing, and nonsense, is zero; and it never passes 24 hours", () => {
    for (const ms of [0, -5, NaN, Infinity]) {
      expect(windowRemainingParts(ms)).toEqual({ hours: 0, minutes: 0 });
    }
    expect(windowRemainingParts(48 * HOUR)).toEqual({ hours: 24, minutes: 0 });
  });
});
