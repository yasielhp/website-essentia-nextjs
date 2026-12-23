import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SNOW, startSnow, stopSnow } from "./snow";

/**
 * The snow run for real, frame by frame, in a fake window: the canvas it adds,
 * the listeners it holds and lets go, the balls a press makes, the pile they
 * leave on the element, and what it draws (read from the calls on the fake
 * canvas: the pile's outline is the only `lineTo` it makes).
 */

type Listener = (event: never) => void;
type Rect = { left: number; top: number; width: number; height: number };

/** A pseudo-random source with a seed, so a run is the same every time. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fakeWindow({
  width = 1440,
  height = 900,
  rect = { left: 272, top: 64, width: 896, height: 72 } as Rect,
  reducedMotion = false,
} = {}) {
  const on = new Map<string, { fn: Listener; options: unknown }[]>();
  const onDoc = new Map<string, Listener[]>();
  const onMotion = new Set<Listener>();
  const frames = new Map<number, (time: number) => void>();
  let nextFrame = 1;
  let clock = 0;
  const draw = { lineTo: [] as [number, number][], arcs: 0, balls: 0 };

  const pen = {
    setTransform() {},
    clearRect() {
      draw.lineTo = [];
      draw.arcs = 0;
      draw.balls = 0;
    },
    beginPath() {},
    moveTo() {},
    lineTo(x: number, y: number) {
      draw.lineTo.push([x, y]);
    },
    closePath() {},
    fill() {},
    stroke() {},
    arc() {
      draw.arcs++;
    },
    createRadialGradient() {
      draw.balls++;
      return { addColorStop() {} };
    },
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
  };

  const body = { children: [] as unknown[], appendChild: (c: unknown) => c };
  body.appendChild = (c: unknown) => {
    body.children.push(c);
    return c;
  };
  const canvas = {
    style: {} as Record<string, string>,
    width: 0,
    height: 0,
    attributes: {} as Record<string, string>,
    setAttribute(name: string, value: string) {
      canvas.attributes[name] = value;
    },
    getContext: () => pen,
    remove() {
      body.children = body.children.filter((c) => c !== canvas);
    },
  };
  const target = {
    isConnected: true,
    getBoundingClientRect: () => ({
      ...rect,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
    }),
  };
  const doc = {
    body,
    documentElement: { clientWidth: width, clientHeight: height },
    visibilityState: "visible",
    createElement: () => canvas,
    querySelector: (selector: string) =>
      selector === SNOW.targetSelector ? target : null,
    addEventListener(type: string, fn: Listener) {
      onDoc.set(type, [...(onDoc.get(type) ?? []), fn]);
    },
    removeEventListener(type: string, fn: Listener) {
      onDoc.set(
        type,
        (onDoc.get(type) ?? []).filter((f) => f !== fn),
      );
    },
  };
  const host = {
    document: doc,
    innerWidth: width,
    innerHeight: height,
    devicePixelRatio: 2,
    matchMedia: () => ({
      matches: reducedMotion,
      addEventListener: (_: string, fn: Listener) => onMotion.add(fn),
      removeEventListener: (_: string, fn: Listener) => onMotion.delete(fn),
    }),
    requestAnimationFrame(fn: (time: number) => void) {
      const id = nextFrame++;
      frames.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id: number) {
      frames.delete(id);
    },
    addEventListener(type: string, fn: Listener, options: unknown) {
      on.set(type, [...(on.get(type) ?? []), { fn, options }]);
    },
    removeEventListener(type: string, fn: Listener) {
      on.set(
        type,
        (on.get(type) ?? []).filter((l) => l.fn !== fn),
      );
    },
  };

  /** Runs `count` frames `ms` apart (one frame is pending at a time). */
  const run = (count: number, ms = 1000 / 60) => {
    for (let n = 0; n < count; n++) {
      const pending = [...frames.entries()];
      expect(pending.length).toBe(1);
      const [id, fn] = pending[0];
      frames.delete(id);
      clock += ms;
      fn(clock);
    }
  };

  const press = (event: Record<string, unknown>) => {
    const full = {
      isPrimary: true,
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      timeStamp: clock,
      clientX: 0,
      clientY: 0,
      preventDefault: () => {
        throw new Error("the snow must not block a press");
      },
      stopPropagation: () => {
        throw new Error("the snow must not stop a press");
      },
      ...event,
    };
    for (const l of on.get(String(event.type)) ?? []) l.fn(full as never);
  };

  const listeners = () =>
    [...on.values()].flat().length +
    [...onDoc.values()].flat().length +
    onMotion.size;

  /** The pile's highest point above the element's top, from its outline. */
  const pileHeight = () =>
    draw.lineTo.reduce((top, [, y]) => Math.max(top, rect.top - y), 0);

  return {
    host: host as unknown as Window & typeof globalThis,
    canvas,
    body,
    doc,
    rect,
    draw,
    frames,
    run,
    press,
    listeners,
    pileHeight,
    onMotion,
    on,
    onDoc,
  };
}

afterEach(() => stopSnow());

describe("starting and stopping the snow", () => {
  test("one canvas over the whole window that takes no pointer events, sharp on a retina screen; stopping takes it all away", () => {
    const w = fakeWindow();
    const stop = startSnow({ host: w.host, random: seeded(1) });
    expect(w.body.children).toEqual([w.canvas]);
    expect(w.canvas.style).toMatchObject({
      position: "fixed",
      top: "0",
      left: "0",
      width: "100%",
      height: "100%",
      pointerEvents: "none",
      zIndex: "30",
    });
    expect(w.canvas.attributes["aria-hidden"]).toBe("true");
    expect([w.canvas.width, w.canvas.height]).toEqual([2880, 1800]);
    expect(w.frames.size).toBe(1);
    // Fades in on its first frame.
    expect(w.canvas.style.opacity).toBe("0");
    w.run(1);
    expect(w.canvas.style.opacity).toBe("1");
    expect(w.listeners()).toBe(7);

    stop();
    expect(w.body.children).toEqual([]);
    expect(w.frames.size).toBe(0);
    expect(w.listeners()).toBe(0);
  });

  test("a second start is the first one; after a stop it can start again", () => {
    const w = fakeWindow();
    const stop = startSnow({ host: w.host, random: seeded(2) });
    expect(startSnow({ host: w.host })).toBe(stop);
    expect(w.body.children.length).toBe(1);
    stopSnow();
    expect(w.body.children.length).toBe(0);
    startSnow({ host: w.host, random: seeded(2) });
    expect(w.body.children.length).toBe(1);
  });

  test("under reduced motion it does not start at all, and it stops if she asks for it while it runs", () => {
    const still = fakeWindow({ reducedMotion: true });
    startSnow({ host: still.host });
    expect(still.body.children).toEqual([]);
    expect(still.listeners()).toBe(0);
    expect(still.frames.size).toBe(0);

    const w = fakeWindow();
    startSnow({ host: w.host, random: seeded(3) });
    for (const fn of w.onMotion) fn({ matches: true } as never);
    expect(w.body.children).toEqual([]);
    expect(w.listeners()).toBe(0);
  });

  test("every window listener is passive", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: seeded(4) });
    const all = [...w.on.values()].flat();
    expect(all.length).toBe(5);
    for (const l of all) expect(l.options).toEqual({ passive: true });
  });

  test("a hidden tab stops the frames; showing it again starts them", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: seeded(5) });
    w.run(3);
    w.doc.visibilityState = "hidden";
    for (const fn of w.onDoc.get("visibilitychange") ?? []) fn({} as never);
    expect(w.frames.size).toBe(0);
    w.doc.visibilityState = "visible";
    for (const fn of w.onDoc.get("visibilitychange") ?? []) fn({} as never);
    expect(w.frames.size).toBe(1);
    w.run(3);
  });
});

describe("the flakes", () => {
  test("150 on a wide screen, 60 on a narrow one", () => {
    const wide = fakeWindow();
    startSnow({ host: wide.host, random: seeded(6) });
    wide.run(1);
    // Scattered over the window at the start: all of them are drawn.
    expect(wide.draw.arcs).toBe(SNOW.flakesDesktop);
    stopSnow();

    const narrow = fakeWindow({
      width: 390,
      height: 844,
      rect: { left: 0, top: 0, width: 390, height: 64 },
    });
    startSnow({ host: narrow.host, random: seeded(6) });
    narrow.run(1);
    expect(narrow.draw.arcs).toBe(SNOW.flakesMobile);
  });

  test("the near ones pile up on the element's top, little by little, never higher than the maximum", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: seeded(7) });
    w.run(60 * 5);
    const early = w.pileHeight();
    expect(early).toBeGreaterThan(0);
    expect(early).toBeLessThan(SNOW.pileMaxHeight / 2);
    w.run(60 * 600);
    expect(w.pileHeight()).toBeGreaterThan(early);
    expect(w.pileHeight()).toBeLessThanOrEqual(SNOW.pileMaxHeight + 1e-3);
    // The outline is drawn over the element's width only.
    for (const [x] of w.draw.lineTo) {
      expect(x).toBeGreaterThanOrEqual(w.rect.left);
      expect(x).toBeLessThanOrEqual(w.rect.left + w.rect.width);
    }
  });

  test("on a phone, where the header is flush with the top of the window, nothing piles up", () => {
    const w = fakeWindow({
      width: 390,
      height: 844,
      rect: { left: 0, top: 0, width: 390, height: 64 },
    });
    startSnow({ host: w.host, random: seeded(8) });
    w.run(60 * 30);
    expect(w.draw.lineTo).toEqual([]);
  });
});

describe("a snowball", () => {
  // No flake is near enough to land (all at the middle depth), so only the
  // balls make a pile.
  const calm = () => 0.5;

  test("grows at the pointer, falls, rests on the pile and melts into it", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: calm });
    w.run(1); // the first frame has no time in it
    w.press({ type: "pointerdown", clientX: 700, clientY: 20 });
    w.run(1);
    expect(w.draw.balls).toBe(1);
    w.run(60 * 3);
    expect(w.draw.balls).toBe(0);
    const height = w.pileHeight();
    expect(height).toBeGreaterThan(2);
    // The bump is where it fell.
    const highest = w.draw.lineTo.reduce((a, b) => (b[1] < a[1] ? b : a));
    expect(Math.abs(highest[0] - 700)).toBeLessThan(20);
  });

  test("away from the element it falls out of the window and leaves nothing", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: calm });
    w.run(1); // the first frame has no time in it
    w.press({ type: "pointerdown", clientX: 700, clientY: 400 });
    w.press({ type: "pointerdown", clientX: 100, clientY: 20 });
    w.run(60 * 3);
    expect(w.draw.balls).toBe(0);
    expect(w.draw.lineTo).toEqual([]);
  });

  test("a press is never blocked nor stopped, and only the main button of a mouse throws", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: calm });
    w.run(1); // the first frame has no time in it
    // `press` throws if either is called.
    w.press({ type: "pointerdown", clientX: 700, clientY: 20, button: 2 });
    w.press({
      type: "pointerdown",
      clientX: 700,
      clientY: 20,
      isPrimary: false,
    });
    w.run(1);
    expect(w.draw.balls).toBe(0);
    w.press({ type: "pointerdown", clientX: 700, clientY: 20 });
    w.run(1);
    expect(w.draw.balls).toBe(1);
  });

  test("a touch throws when let go as a tap; one that becomes a scroll, or is held, throws none", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: calm });
    w.run(1); // the first frame has no time in it
    const touch = { pointerType: "touch", clientX: 700, clientY: 20 };
    w.press({ ...touch, type: "pointerdown" });
    w.run(1);
    expect(w.draw.balls).toBe(0);
    w.press({ ...touch, type: "pointercancel" });
    w.press({ ...touch, type: "pointerup" });
    w.run(1);
    expect(w.draw.balls).toBe(0);

    w.press({ ...touch, type: "pointerdown" });
    w.press({ ...touch, type: "pointerup", clientY: 60 });
    w.run(1);
    expect(w.draw.balls).toBe(0);

    w.press({ ...touch, type: "pointerdown", timeStamp: 0 });
    w.press({ ...touch, type: "pointerup", timeStamp: SNOW.tapMs + 1 });
    w.run(1);
    expect(w.draw.balls).toBe(0);

    w.press({ ...touch, type: "pointerdown", timeStamp: 0 });
    w.press({ ...touch, type: "pointerup", timeStamp: 100, clientX: 704 });
    w.run(1);
    expect(w.draw.balls).toBe(1);
  });

  test("no more than the maximum at once, and the pile never above its maximum however many land", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: calm });
    w.run(1); // the first frame has no time in it
    for (let n = 0; n < SNOW.maxBalls + 5; n++) {
      w.press({ type: "pointerdown", clientX: 700, clientY: 10 });
    }
    w.run(1);
    expect(w.draw.balls).toBe(SNOW.maxBalls);
    for (let round = 0; round < 4; round++) {
      w.run(60 * 3);
      for (let n = 0; n < SNOW.maxBalls; n++) {
        w.press({ type: "pointerdown", clientX: 700, clientY: 10 });
      }
    }
    w.run(60 * 3);
    expect(w.pileHeight()).toBeLessThanOrEqual(SNOW.pileMaxHeight + 1e-3);
    expect(w.pileHeight()).toBeGreaterThan(SNOW.pileMaxHeight / 2);
  });
});

describe("an element that moves or changes width", () => {
  test("keeps its snow when it narrows, and the pile follows it when it moves", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: () => 0.5 });
    w.press({ type: "pointerdown", clientX: 720, clientY: 20 });
    w.run(60 * 3);
    const before = w.pileHeight();
    expect(before).toBeGreaterThan(2);

    w.rect.left = 496;
    w.rect.width = 448;
    for (const l of w.on.get("resize") ?? []) l.fn({} as never);
    w.run(1);
    expect(w.pileHeight()).toBeGreaterThan(before / 2);
    for (const [x] of w.draw.lineTo) {
      expect(x).toBeGreaterThanOrEqual(496);
      expect(x).toBeLessThanOrEqual(496 + 448);
    }

    w.rect.top = 120;
    for (const l of w.on.get("scroll") ?? []) l.fn({} as never);
    w.run(1);
    expect(w.pileHeight()).toBeGreaterThan(before / 2);
    // Its outline closes one pixel into the element, so no seam shows.
    expect(Math.max(...w.draw.lineTo.map(([, y]) => y))).toBeLessThanOrEqual(
      121,
    );
  });
});

describe("where it is mounted", () => {
  const read = (path: string) =>
    readFileSync(join(import.meta.dir, "../../..", path), "utf8");

  test("in the public page layout only, with its code loaded apart, and the header is what it piles up on", () => {
    const layout = read("app/(site)/[locale]/(page)/layout.tsx");
    expect(layout).toContain("<SnowLoader />");
    expect(read("app/(site)/[locale]/layout.tsx")).not.toContain("Snow");
    const loader = read("app/components/snow/loader.tsx");
    expect(loader).toContain('import("./snow")');
    expect(loader).not.toMatch(/from "\.\/snow"/);
    expect(read("app/components/header.tsx")).toMatch(
      /<header\s+data-snow-target/,
    );
  });
});
