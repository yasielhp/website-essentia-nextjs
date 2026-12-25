import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SNOW, startSnow, stopSnow } from "./snow";

/**
 * The snow run for real, frame by frame, in a fake window: the canvas it adds,
 * the listeners it holds and lets go, the balls a press makes, the piles they
 * leave on the elements, the pointer brushing them off, and what it draws
 * (read from the calls on the fake canvas: a pile's outline is the only
 * `lineTo` it makes, its top first and then back along the element's edge).
 */

type Listener = (event: never) => void;
type Rect = { left: number; top: number; width: number; height: number };
type Target = {
  rect: Rect;
  /** Its top corners' radius (px). */
  radius: number;
  /** Its parent's opacity (the hero's words fade as the page scrolls). */
  parentOpacity: number;
};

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

/** The floating header on a wide screen: 896 px wide, 64 px from the top. */
const header = (radius = 0): Target => ({
  rect: { left: 272, top: 64, width: 896, height: 72 },
  radius,
  parentOpacity: 1,
});

function fakeWindow({
  width = 1440,
  height = 900,
  targets = [header()],
  reducedMotion = false,
}: {
  width?: number;
  height?: number;
  targets?: Target[];
  reducedMotion?: boolean;
} = {}) {
  const on = new Map<string, { fn: Listener; options: unknown }[]>();
  const onDoc = new Map<string, Listener[]>();
  const onMotion = new Set<Listener>();
  const frames = new Map<number, (time: number) => void>();
  let nextFrame = 1;
  let clock = 0;
  const draw = {
    lineTo: [] as [number, number][],
    arcs: 0,
    /** Where each one was drawn, in order (the flakes first). */
    at: [] as [number, number][],
    balls: 0,
  };

  const pen = {
    setTransform() {},
    clearRect() {
      draw.lineTo = [];
      draw.arcs = 0;
      draw.at = [];
      draw.balls = 0;
    },
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo(x: number, y: number) {
      draw.lineTo.push([x, y]);
    },
    closePath() {},
    fill() {},
    stroke() {},
    arc(x: number, y: number) {
      draw.arcs++;
      draw.at.push([x, y]);
    },
    createRadialGradient() {
      draw.balls++;
      return { addColorStop() {} };
    },
    createLinearGradient() {
      return { addColorStop() {} };
    },
    fillStyle: "" as unknown,
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    shadowColor: "",
    shadowBlur: 0,
    shadowOffsetY: 0,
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

  type Node = {
    computed: () => Record<string, string>;
    parentElement: Node | null;
    getBoundingClientRect?: () => Rect & { right: number; bottom: number };
  };
  const nodes = new Map<Target, Node>();
  const nodeOf = (target: Target): Node => {
    const known = nodes.get(target);
    if (known) return known;
    const parent: Node = {
      computed: () => ({ opacity: String(target.parentOpacity) }),
      parentElement: null,
    };
    const node: Node = {
      computed: () => ({
        opacity: "1",
        borderTopLeftRadius: `${target.radius}px`,
        borderTopRightRadius: `${target.radius}px`,
      }),
      parentElement: parent,
      getBoundingClientRect: () => ({
        ...target.rect,
        right: target.rect.left + target.rect.width,
        bottom: target.rect.top + target.rect.height,
      }),
    };
    nodes.set(target, node);
    return node;
  };

  const doc = {
    body,
    documentElement: { clientWidth: width, clientHeight: height },
    visibilityState: "visible",
    createElement: () => canvas,
    querySelectorAll: (selector: string) =>
      selector === SNOW.targetSelector ? targets.map(nodeOf) : [],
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
    getComputedStyle: (node: Node) => node.computed(),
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

  const fire = (type: string) => {
    for (const l of on.get(type) ?? []) l.fn({} as never);
  };

  const listeners = () =>
    [...on.values()].flat().length +
    [...onDoc.values()].flat().length +
    onMotion.size;

  /** The outline's points over `target` (from `x0` to `x1`, its whole width by default). */
  const outline = (target: Target, x0?: number, x1?: number) => {
    const from = x0 ?? target.rect.left;
    const to = x1 ?? target.rect.left + target.rect.width;
    // Only its own: another element's outline can share its columns.
    const above = target.rect.top - SNOW.pileMaxHeight - 1;
    const below = target.rect.top + target.rect.height;
    return draw.lineTo.filter(
      ([x, y]) => x >= from && x <= to && y >= above && y <= below,
    );
  };

  /** A pile's highest point above its element's top, from its outline. */
  const pileHeight = (target = targets[0], x0?: number, x1?: number) =>
    outline(target, x0, x1).reduce(
      (top, [, y]) => Math.max(top, target.rect.top - y),
      0,
    );

  return {
    host: host as unknown as Window & typeof globalThis,
    canvas,
    body,
    doc,
    targets,
    draw,
    frames,
    run,
    press,
    fire,
    listeners,
    outline,
    pileHeight,
    onMotion,
    on,
    onDoc,
    now: () => clock,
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
    expect(w.listeners()).toBe(9);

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
    expect(all.length).toBe(7);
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
      targets: [
        {
          rect: { left: 0, top: 0, width: 390, height: 64 },
          radius: 0,
          parentOpacity: 1,
        },
      ],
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
      expect(x).toBeGreaterThanOrEqual(272);
      expect(x).toBeLessThanOrEqual(272 + 896);
    }
  });

  test("they pile up on every element marked, a button under the header too, each under its own maximum", () => {
    const button: Target = {
      rect: { left: 600, top: 480, width: 180, height: 48 },
      radius: 24,
      parentOpacity: 1,
    };
    const w = fakeWindow({ targets: [header(16), button] });
    startSnow({ host: w.host, random: seeded(9) });
    w.run(60 * 120);
    expect(w.pileHeight(w.targets[0])).toBeGreaterThan(5);
    const onButton = w.pileHeight(button);
    expect(onButton).toBeGreaterThan(2);
    expect(onButton).toBeLessThanOrEqual(48 * SNOW.pileHeightShare + 1e-3);
  });

  test("on a phone, where the header is flush with the top of the window, nothing piles up", () => {
    const w = fakeWindow({
      width: 390,
      height: 844,
      targets: [
        {
          rect: { left: 0, top: 0, width: 390, height: 64 },
          radius: 0,
          parentOpacity: 1,
        },
      ],
    });
    startSnow({ host: w.host, random: seeded(8) });
    w.run(60 * 30);
    expect(w.draw.lineTo).toEqual([]);
  });
});

describe("a snowball", () => {
  // No flake lands (none is near enough), so only the balls make a pile.
  const calm = () => 0.3;

  test("grows at the pointer, falls, rests on the pile and melts into it", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: calm });
    w.run(1); // the first frame has no time in it
    w.press({ type: "pointerdown", clientX: 700, clientY: 20 });
    w.run(1);
    expect(w.draw.balls).toBe(1);
    w.run(60 * 3);
    expect(w.draw.balls).toBe(0);
    expect(w.pileHeight()).toBeGreaterThan(2);
    // The bump is where it fell.
    const highest = w.draw.lineTo.reduce((a, b) => (b[1] < a[1] ? b : a));
    expect(Math.abs(highest[0] - 700)).toBeLessThan(20);
  });

  test("away from the elements it falls out of the window and leaves nothing", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: calm });
    w.run(1);
    w.press({ type: "pointerdown", clientX: 700, clientY: 400 });
    w.press({ type: "pointerdown", clientX: 100, clientY: 20 });
    w.run(60 * 3);
    expect(w.draw.balls).toBe(0);
    expect(w.draw.lineTo).toEqual([]);
  });

  test("a press is never blocked nor stopped, and only the main button of a mouse throws", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: calm });
    w.run(1);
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
    w.run(1);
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
    w.run(1);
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

  test("on a faded element nothing lands and its snow is not drawn", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: calm });
    w.run(1);
    w.press({ type: "pointerdown", clientX: 700, clientY: 20 });
    w.run(60 * 3);
    expect(w.pileHeight()).toBeGreaterThan(2);
    w.targets[0].parentOpacity = 0;
    w.fire("scroll");
    w.run(1);
    expect(w.draw.lineTo).toEqual([]);
    w.press({ type: "pointerdown", clientX: 900, clientY: 20 });
    w.run(60 * 3);
    w.targets[0].parentOpacity = 1;
    w.fire("scroll");
    w.run(1);
    // The pile it had is back; the second ball fell through.
    expect(w.pileHeight(w.targets[0], 880, 920)).toBeLessThan(1);
    expect(w.pileHeight(w.targets[0], 690, 710)).toBeGreaterThan(2);
  });
});

describe("the pointer brushing the snow off", () => {
  const calm = () => 0.3;
  const snowed = (radius = 0) => {
    const w = fakeWindow({ targets: [header(radius)] });
    startSnow({ host: w.host, random: calm });
    w.run(1);
    for (const x of [660, 700, 740]) {
      w.press({ type: "pointerdown", clientX: x, clientY: 10 });
    }
    w.run(60 * 3);
    return w;
  };
  const move = (
    w: ReturnType<typeof fakeWindow>,
    points: [number, number][],
  ) => {
    for (const [x, y] of points) {
      w.press({
        type: "pointermove",
        clientX: x,
        clientY: y,
        timeStamp: w.now(),
      });
      w.run(1);
    }
  };

  test("passing through the snow knocks it off where the pointer went, and the bits fall away", () => {
    const w = snowed();
    expect(w.pileHeight(w.targets[0], 690, 710)).toBeGreaterThan(8);
    const flakes = w.draw.arcs;
    move(w, [
      [640, 56],
      [680, 56],
      [720, 56],
      [760, 56],
    ]);
    expect(w.pileHeight(w.targets[0], 690, 710)).toBeLessThan(3);
    // The bits it knocked off are drawn besides the flakes.
    expect(w.draw.arcs).toBeGreaterThan(flakes);
  });

  test("over the snow, or inside the element under it, it touches nothing", () => {
    const w = snowed();
    const before = w.pileHeight(w.targets[0], 690, 710);
    move(w, [
      [640, 5],
      [760, 5],
    ]);
    // A pause, so the two are not one stroke (one would cross the snow).
    w.run(10);
    move(w, [
      [640, 110],
      [760, 110],
    ]);
    expect(w.pileHeight(w.targets[0], 690, 710)).toBeGreaterThan(before * 0.8);
  });
});

describe("the mouse and the falling flakes", () => {
  /** The same snow with and without the pointer's moves, at the same instant. */
  const fall = (event: Record<string, unknown> | null, after = () => {}) => {
    const w = fakeWindow({ targets: [] });
    startSnow({ host: w.host, random: seeded(7) });
    w.run(1);
    // A quick stroke to the right across the middle of the screen.
    for (let x = 400; x <= 1000; x += 20) {
      if (event) {
        w.press({
          type: "pointermove",
          clientX: x,
          clientY: 450,
          timeStamp: w.now(),
          ...event,
        });
      }
      w.run(1);
    }
    after();
    const at = [...w.draw.at];
    stopSnow();
    return at;
  };
  const moved = (a: [number, number][], b: [number, number][]) =>
    a.flatMap(([x, y], i) => {
      const by = Math.hypot(b[i]![0] - x, b[i]![1] - y);
      return by > 2 ? [{ x, y, dx: b[i]![0] - x }] : [];
    });

  test("a stroke moves the ones near its path, carried along with it, and no other", () => {
    const pushed = moved(fall(null), fall({}));
    expect(pushed.length).toBeGreaterThan(3);
    const along = pushed.filter(({ dx }) => dx > 0).length;
    expect(along).toBeGreaterThan(pushed.length / 2);
    for (const { y } of pushed) {
      expect(Math.abs(y - 450)).toBeLessThan(SNOW.pushRadius + 80);
    }
  });

  test("a finger moves none", () => {
    expect(fall({ pointerType: "touch" })).toEqual(fall(null));
  });

  test("out of the window it pushes nothing any more", () => {
    const w = fakeWindow({ targets: [] });
    startSnow({ host: w.host, random: seeded(7) });
    w.run(1);
    w.press({ type: "pointermove", clientX: 700, clientY: 450 });
    w.press({ type: "pointerout", relatedTarget: null });
    w.run(60);
    const left = [...w.draw.at];
    stopSnow();
    const calm = fakeWindow({ targets: [] });
    startSnow({ host: calm.host, random: seeded(7) });
    calm.run(61);
    expect(left).toEqual(calm.draw.at);
  });
});

describe("an element with rounded corners", () => {
  test("the snow follows its corners down instead of standing square over them", () => {
    const lowestNearLeft = (radius: number) => {
      const w = fakeWindow({ targets: [header(radius)] });
      startSnow({ host: w.host, random: seeded(11) });
      w.run(60 * 60);
      stopSnow();
      // The way back along the element's edge: its lowest point at the left end.
      return Math.max(
        ...w.outline(w.targets[0], 272, 282).map(([, y]) => y - 64),
      );
    };
    expect(lowestNearLeft(0)).toBeLessThanOrEqual(0.5);
    expect(lowestNearLeft(16)).toBeGreaterThan(5);
  });
});

describe("an element that moves, changes width or goes away", () => {
  test("keeps its snow when it narrows, the pile follows it when it moves, and it is dropped when the element goes", () => {
    const w = fakeWindow();
    startSnow({ host: w.host, random: () => 0.3 });
    w.run(1);
    w.press({ type: "pointerdown", clientX: 720, clientY: 20 });
    w.run(60 * 3);
    const before = w.pileHeight();
    expect(before).toBeGreaterThan(2);

    const rect = w.targets[0].rect;
    rect.left = 496;
    rect.width = 448;
    w.fire("resize");
    w.run(1);
    expect(w.pileHeight()).toBeGreaterThan(before / 2);
    for (const [x] of w.draw.lineTo) {
      expect(x).toBeGreaterThanOrEqual(496);
      expect(x).toBeLessThanOrEqual(496 + 448);
    }

    rect.top = 120;
    w.fire("scroll");
    w.run(1);
    expect(w.pileHeight()).toBeGreaterThan(before / 2);
    // Its outline closes half a pixel into the element, so no seam shows.
    expect(Math.max(...w.draw.lineTo.map(([, y]) => y))).toBeLessThanOrEqual(
      120.5,
    );

    w.targets.length = 0;
    w.run(30);
    expect(w.draw.lineTo).toEqual([]);
  });
});

describe("where it is mounted", () => {
  const read = (path: string) =>
    readFileSync(join(import.meta.dir, "../../..", path), "utf8");

  test("in the public page layout only, with its code loaded apart; the header and the hero's two buttons are what it piles up on", () => {
    const layout = read("app/(site)/[locale]/(page)/layout.tsx");
    expect(layout).toContain("<SnowLoader />");
    expect(read("app/(site)/[locale]/layout.tsx")).not.toContain("Snow");
    const loader = read("app/components/snow/loader.tsx");
    expect(loader).toContain('import("./snow")');
    expect(loader).not.toMatch(/from "\.\/snow"/);
    expect(read("app/components/header.tsx")).toMatch(
      /<header\s+data-snow-target/,
    );
    const hero = read("app/components/sections/home/hero.tsx");
    expect(hero.match(/<Button\s+data-snow-target/g)?.length).toBe(2);
  });
});
