import { describe, expect, test } from "bun:test";
import {
  choosePhoto,
  fitWithin,
  formatWeight,
  MAX_PHOTO_SIDE,
  PHOTO_QUALITIES,
  TARGET_PHOTO_BYTES,
} from "./photo-size";

describe("how small a photo is made", () => {
  test("one that fits is left as it is, never made larger", () => {
    expect(fitWithin(800, 600, MAX_PHOTO_SIDE)).toEqual({
      width: 800,
      height: 600,
    });
    expect(fitWithin(1600, 1200, MAX_PHOTO_SIDE)).toEqual({
      width: 1600,
      height: 1200,
    });
  });

  test("a larger one is scaled to the limit on its long side, keeping its shape", () => {
    expect(fitWithin(4000, 3000, 2000)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(3000, 4000, 2000)).toEqual({ width: 1500, height: 2000 });
    expect(fitWithin(8000, 10, 2000)).toEqual({ width: 2000, height: 3 });
  });

  test("a size that is not one never makes a canvas of nothing", () => {
    expect(fitWithin(0, 0, 2000)).toEqual({ width: 1, height: 1 });
  });
});

describe("a file's weight, as a person reads it", () => {
  test("kilobytes under a megabyte, megabytes with one decimal over it, in each language's figures", () => {
    expect(formatWeight(812 * 1024, "es")).toBe("812 KB");
    expect(formatWeight(1.4 * 1024 * 1024, "es")).toBe("1,4 MB");
    expect(formatWeight(1.4 * 1024 * 1024, "en")).toBe("1.4 MB");
    expect(formatWeight(10, "es")).toBe("1 KB");
  });
});

describe("which encoding of a photo goes", () => {
  const KB = 1024;
  const LIMIT = 4 * 1024 * KB;
  const made = (...sizes: number[]) => sizes.map((size, i) => ({ i, size }));

  test("the sizes: a phone's screen, a few hundred kilobytes, the best quality first", () => {
    expect(MAX_PHOTO_SIDE).toBe(1600);
    expect(TARGET_PHOTO_BYTES).toBe(800 * KB);
    expect([...PHOTO_QUALITIES]).toEqual(
      [...PHOTO_QUALITIES].sort((a, b) => b - a),
    );
  });

  test("the best quality under the target goes", () => {
    const tries = made(1200 * KB, 700 * KB, 500 * KB);
    expect(choosePhoto(tries, null, LIMIT)).toBe(tries[1]!);
  });

  test("none under the target: the smallest one the server takes", () => {
    const tries = made(3000 * KB, 2000 * KB, 1500 * KB);
    expect(choosePhoto(tries, null, LIMIT)).toBe(tries[2]!);
    expect(choosePhoto(made(5000 * KB), null, LIMIT)).toBeNull();
  });

  test("a light original goes as it is when drawing it again gained nothing", () => {
    const original = { i: -1, size: 300 * KB, sendable: true };
    expect(choosePhoto(made(400 * KB), original, LIMIT)).toBe(original);
    // Heavier than what was made: the made one goes.
    const heavy = { i: -1, size: 5000 * KB, sendable: true };
    const tries = made(600 * KB);
    expect(choosePhoto(tries, heavy, LIMIT)).toBe(tries[0]!);
  });

  test("an original WhatsApp would not take (a WebP, a HEIC) never goes as it is", () => {
    const webp = { i: -1, size: 100 * KB, sendable: false };
    const tries = made(300 * KB);
    expect(choosePhoto(tries, webp, LIMIT)).toBe(tries[0]!);
    // And when the browser could not draw it either, nothing goes.
    const none: { i: number; size: number }[] = [];
    expect(choosePhoto(none, webp, LIMIT)).toBeNull();
  });

  test("the browser could not draw a photo the server takes: it goes as it is, if it fits", () => {
    const none: { i: number; size: number }[] = [];
    const jpeg = { i: -1, size: 2000 * KB, sendable: true };
    expect(choosePhoto(none, jpeg, LIMIT)).toBe(jpeg);
    expect(choosePhoto(none, { ...jpeg, size: 6000 * KB }, LIMIT)).toBeNull();
  });
});
