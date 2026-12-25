import { describe, expect, test } from "bun:test";
import {
  createBase,
  createCeiling,
  createPile,
  depositBell,
  heightAt,
  pileArea,
  pushFrom,
  rescalePile,
  settleFactor,
  settlePile,
  sweepDisk,
} from "./physics";

/** The pile of snow on the element, column by column, with no browser. */

const MAX = 40;

describe("the ceiling of the pile", () => {
  test("the full height in the middle, rounded down to almost nothing at both ends, the same on both sides", () => {
    const ceiling = createCeiling(400, MAX);
    expect(ceiling[200]).toBe(MAX);
    expect(ceiling[0]).toBeGreaterThan(0);
    expect(ceiling[0]).toBeLessThan(MAX / 2);
    for (let i = 0; i < 200; i++) {
      expect(ceiling[i]).toBeCloseTo(ceiling[399 - i], 5);
      expect(ceiling[i + 1]).toBeGreaterThanOrEqual(ceiling[i]);
    }
  });
});

describe("laying snow on it", () => {
  test("a bell holds the snow it was given, highest where it fell", () => {
    const pile = createPile(400);
    const ceiling = createCeiling(400, MAX);
    depositBell(pile, ceiling, 200, 300, 10);
    // Within 1 %: the bell is cut three spreads from its centre.
    expect(Math.abs(pileArea(pile) - 300)).toBeLessThan(3);
    expect(pile[200]).toBeGreaterThan(pile[190]);
    expect(pile[190]).toBeGreaterThan(pile[180]);
    expect(pile[180]).toBeCloseTo(pile[220], 5);
  });

  test("never above the ceiling, however much falls, even at the ends", () => {
    const pile = createPile(400);
    const ceiling = createCeiling(400, MAX);
    for (const at of [0, 5, 200, 394, 399]) {
      for (let n = 0; n < 50; n++) depositBell(pile, ceiling, at, 5_000, 6);
    }
    for (let i = 0; i < pile.length; i++) {
      expect(pile[i]).toBeLessThanOrEqual(ceiling[i] + 1e-6);
    }
    expect(pile[200]).toBeCloseTo(MAX, 3);
  });

  test("nothing, or no spread, adds nothing", () => {
    const pile = createPile(50);
    const ceiling = createCeiling(50, MAX);
    depositBell(pile, ceiling, 25, 0, 5);
    depositBell(pile, ceiling, 25, 100, 0);
    depositBell(pile, ceiling, 25, Number.NaN, 5);
    expect(pileArea(pile)).toBe(0);
  });
});

describe("the snow settling", () => {
  test("a peak slumps sideways into a soft mound, and the snow stays (away from the ends)", () => {
    const pile = createPile(400);
    const ceiling = createCeiling(400, MAX);
    const scratch = createPile(400);
    pile[200] = 30;
    const before = pileArea(pile);
    let peak = 30;
    for (let n = 0; n < 120; n++)
      peak = settlePile(pile, ceiling, 0.08, scratch);
    expect(peak).toBeLessThan(10);
    expect(pile[200]).toBe(peak);
    expect(pile[195]).toBeGreaterThan(0);
    expect(pile[195]).toBeCloseTo(pile[205], 5);
    expect(pileArea(pile)).toBeCloseTo(before, 3);
  });

  test("a little slides off the ends, and none climbs above a rounded end's ceiling", () => {
    const pile = createPile(100);
    const ceiling = createCeiling(100, MAX);
    const scratch = createPile(100);
    pile.set(ceiling);
    const before = pileArea(pile);
    for (let n = 0; n < 60; n++) settlePile(pile, ceiling, 0.5, scratch);
    expect(pileArea(pile)).toBeLessThan(before);
    for (let i = 0; i < pile.length; i++) {
      expect(pile[i]).toBeLessThanOrEqual(ceiling[i] + 1e-6);
    }
  });

  test("a factor of 0 moves nothing; the peak it answers is the highest column", () => {
    const pile = createPile(10);
    const ceiling = createCeiling(10, MAX);
    pile[4] = 3;
    pile[5] = 7;
    expect(settlePile(pile, ceiling, 0, createPile(10))).toBeCloseTo(7, 5);
    expect(Array.from(pile)).toEqual([0, 0, 0, 0, 3, 7, 0, 0, 0, 0]);
  });

  test("it slumps at the same pace whatever the frame rate", () => {
    expect(settleFactor(0.08, 1 / 60)).toBeCloseTo(0.08, 10);
    expect(settleFactor(0.08, 1 / 30)).toBeCloseTo(1 - 0.92 * 0.92, 10);
    expect(settleFactor(0.08, 0)).toBe(0);
  });
});

describe("a pile on an element that changes width", () => {
  test("keeps its snow, stretched or squeezed to the new width", () => {
    const pile = createPile(401);
    for (let i = 0; i < pile.length; i++) pile[i] = i / 10;
    const narrow = rescalePile(pile, 201);
    expect(narrow.length).toBe(201);
    expect(narrow[0]).toBeCloseTo(0, 5);
    expect(narrow[100]).toBeCloseTo(20, 4);
    expect(narrow[200]).toBeCloseTo(40, 4);
    const wide = rescalePile(narrow, 801);
    expect(wide[400]).toBeCloseTo(20, 4);
  });

  test("the same width is a copy, and a one-column pile is spread out", () => {
    const pile = createPile(3);
    pile.set([1, 2, 3]);
    const copy = rescalePile(pile, 3);
    expect(Array.from(copy)).toEqual([1, 2, 3]);
    expect(copy).not.toBe(pile);
    const one = createPile(1);
    one[0] = 5;
    expect(Array.from(rescalePile(one, 4))).toEqual([5, 5, 5, 5]);
  });
});

describe("the height of the snow at a point", () => {
  test("between two columns it is in between, and outside the element there is none", () => {
    const pile = createPile(3);
    pile.set([0, 10, 20]);
    expect(heightAt(pile, 0.5)).toBeCloseTo(5, 5);
    expect(heightAt(pile, 2)).toBe(20);
    expect(heightAt(pile, -1)).toBe(0);
    expect(heightAt(pile, 2.5)).toBe(0);
    expect(heightAt(pile, Number.NaN)).toBe(0);
  });
});

describe("an element with rounded corners", () => {
  test("its top edge follows each corner's curve down, and is straight between them", () => {
    const base = createBase(200, 16, 16);
    expect(base[100]).toBe(0);
    expect(base[16]).toBe(0);
    // Half a column from the end the curve is most of the radius down.
    expect(base[0]).toBeGreaterThan(10);
    expect(base[0]).toBeLessThan(16);
    for (let i = 0; i < 16; i++) {
      expect(base[i]).toBeGreaterThanOrEqual(base[i + 1]);
      expect(base[i]).toBeCloseTo(base[199 - i], 5);
    }
  });

  test("a pill's radius is half its height and never more than half its width; square corners have none", () => {
    expect(Array.from(createBase(50, 0, 0)).every((d) => d === 0)).toBe(true);
    const narrow = createBase(20, 999, 999);
    expect(narrow[0]).toBeLessThanOrEqual(10);
    const onlyLeft = createBase(100, 24, 0);
    expect(onlyLeft[0]).toBeGreaterThan(0);
    expect(onlyLeft[99]).toBe(0);
  });

  test("the snow's ceiling rounds off over each corner's own length", () => {
    const ceiling = createCeiling(200, MAX, 30, 8);
    expect(ceiling[100]).toBe(MAX);
    expect(ceiling[20]).toBeLessThan(MAX);
    expect(ceiling[190]).toBe(MAX);
    expect(ceiling[199]).toBeLessThan(MAX / 2);
  });
});

describe("the pointer brushing the snow off", () => {
  const TOP = 100;
  const full = () => {
    const pile = createPile(200);
    pile.fill(20);
    return pile;
  };

  test("what it passes through comes off, with all the snow above it; what is under it stays", () => {
    const pile = full();
    const base = createBase(200, 0, 0);
    // Through the middle of the snow, 10 px above the element.
    const removed = sweepDisk(pile, base, TOP, 100, TOP - 10, 14);
    expect(removed).toBeGreaterThan(0);
    // Straight under the centre the disk reaches 4 px above the element.
    expect(pile[100]).toBeCloseTo(0, 5);
    expect(pile[90]).toBeGreaterThan(0);
    expect(pile[90]).toBeLessThan(20);
    expect(pile[80]).toBe(20);
    expect(pile[120]).toBe(20);
    expect(removed).toBeCloseTo(
      200 * 20 - Array.from(pile).reduce((a, b) => a + b, 0),
      3,
    );
  });

  test("grazing the top only skims it", () => {
    const pile = full();
    sweepDisk(pile, createBase(200, 0, 0), TOP, 100, TOP - 30, 14);
    expect(pile[100]).toBeCloseTo(16, 5);
  });

  test("above the snow, or inside the element under it, nothing comes off", () => {
    const pile = full();
    const base = createBase(200, 0, 0);
    expect(sweepDisk(pile, base, TOP, 100, TOP - 60, 14)).toBe(0);
    expect(sweepDisk(pile, base, TOP, 100, TOP + 20, 14)).toBe(0);
    expect(Array.from(pile).every((h) => h === 20)).toBe(true);
  });
});

describe("the mouse pushing a flake", () => {
  const push = (dx: number, dy: number, vx = 0, vy = 0) =>
    pushFrom(dx, dy, vx, vy, 100, 1000, 5, 0.01);

  test("away from it, harder the closer, and nothing out of its reach", () => {
    expect(push(50, 0)[0]).toBeGreaterThan(0);
    expect(push(-50, 0)[0]).toBeLessThan(0);
    expect(push(0, -50)[1]).toBeLessThan(0);
    expect(push(20, 0)[0]).toBeGreaterThan(push(60, 0)[0]);
    expect(push(100, 0, 900)).toEqual([0, 0]);
  });

  test("a moving one pushes harder and carries it along", () => {
    expect(push(0, 50, 0, 600)[1]).toBeGreaterThan(push(0, 50)[1]);
    expect(push(0, 50, 600)[0]).toBeGreaterThan(0);
  });

  test("right on top of it, still, it is no more than nothing: never a NaN", () => {
    expect(push(0, 0)).toEqual([0, 0]);
  });
});
