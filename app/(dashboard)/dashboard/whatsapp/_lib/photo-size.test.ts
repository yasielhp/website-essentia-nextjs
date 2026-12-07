import { describe, expect, test } from "bun:test";
import { fitWithin, formatWeight, MAX_PHOTO_SIDE } from "./photo-size";

describe("how small a photo is made", () => {
  test("one that fits is left as it is, never made larger", () => {
    expect(fitWithin(800, 600, MAX_PHOTO_SIDE)).toEqual({
      width: 800,
      height: 600,
    });
    expect(fitWithin(2000, 1500, 2000)).toEqual({ width: 2000, height: 1500 });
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
