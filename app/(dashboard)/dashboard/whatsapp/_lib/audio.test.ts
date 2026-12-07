import { describe, expect, test } from "bun:test";
import { AUDIO_SPEEDS, formatClock, knownDuration, nextSpeed } from "./audio";

describe("the audio player's sums", () => {
  test("a clock: seconds, minutes, and hours only when there are some", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(7.9)).toBe("0:07");
    expect(formatClock(65)).toBe("1:05");
    expect(formatClock(760)).toBe("12:40");
    expect(formatClock(3723)).toBe("1:02:03");
  });

  test("what is not a time is 0:00, never NaN", () => {
    for (const odd of [NaN, Infinity, -3, null, undefined]) {
      expect(formatClock(odd)).toBe("0:00");
    }
  });

  test("the speeds turn 1, 1.5, 2 and round again", () => {
    expect(AUDIO_SPEEDS).toEqual([1, 1.5, 2]);
    expect(nextSpeed(1)).toBe(1.5);
    expect(nextSpeed(1.5)).toBe(2);
    expect(nextSpeed(2)).toBe(1);
  });

  test("a length is known only when it is a real, positive number", () => {
    expect(knownDuration(12.5)).toBe(12.5);
    for (const odd of [0, NaN, Infinity, -1, null, undefined]) {
      expect(knownDuration(odd)).toBeNull();
    }
  });
});
