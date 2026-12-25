import {
  createBase,
  createCeiling,
  createPile,
  defaultEdge,
  depositBell,
  heightAt,
  pushFrom,
  rescalePile,
  settleFactor,
  settlePile,
  sweepDisk,
} from "./physics";
import { REDUCED_MOTION_QUERY } from "./season";

/**
 * The winter snow of the public site: one canvas over the whole window, in
 * plain JavaScript (no GSAP here: it is a particle simulation, not a tween).
 *
 *  - Flakes fall all the time, each at its own size, speed and sway.
 *  - Every element marked `data-snow-target` (the floating header, the home
 *    hero's two buttons) gathers a pile on its top edge. A near flake that
 *    crosses one lands there by chance (`landChance`); the rest fall on, past
 *    it or onto the next one, so the page under the header keeps its snow.
 *    The far flakes never land.
 *  - The pile sits on the element's real top edge: on rounded corners it
 *    follows the curve down (`createBase`), so a card or a pill keeps its shape.
 *  - The pointer brushes it off: passing through the snow knocks off what it
 *    touches, which falls away as small bits.
 *  - A mouse moves the falling flakes too: they part round it, and a quick
 *    stroke blows them along; they slow down and fall on as before. A finger
 *    does not (there the pointer is a scroll).
 *  - A press anywhere makes a snowball at the pointer: it grows for an
 *    instant, then drops. On an element it rests on the pile and melts into
 *    it, adding its snow; anywhere else it falls out of the window.
 *
 * The canvas takes no pointer events, and the pointer is only listened to
 * (passive, never `preventDefault` nor `stopPropagation`), so every link and
 * button works exactly as without it. A touch makes its ball when it is let go
 * as a TAP: a touch that turns into a scroll is cancelled by the browser and
 * makes none, or every scroll on a phone would throw one.
 *
 * An element whose top is not on screen with room above it (on a phone the
 * header is flush with the top of the window) or that is faded out (the hero's
 * words fade as the page scrolls) gathers nothing and shows none; its pile is
 * kept meanwhile, and stretched or squeezed when it changes width.
 *
 * `startSnow` starts it (once: a second call returns the first one's stop) and
 * returns what stops it; `stopSnow` stops whatever is running. Stopping removes
 * the canvas, every listener and the frame loop. It does not start under
 * reduced motion, and stops if the visitor asks for it while it runs.
 */
export const SNOW = {
  /** The elements the snow piles up on. */
  targetSelector: "[data-snow-target]",
  /** How many flakes, on a wide screen and on a narrow one. */
  flakesDesktop: 150,
  flakesMobile: 60,
  /** Up to this width (CSS px) the screen is a narrow one. */
  mobileMaxWidth: 767,
  /** A flake's radius, far to near (px). */
  flakeRadius: [0.8, 3] as const,
  /** A flake's falling speed, far to near (px/s). */
  flakeSpeed: [28, 78] as const,
  /** How far a flake sways left and right (px). */
  flakeSway: [4, 18] as const,
  /** A steady drift to the right (px/s); negative blows left. */
  wind: 8,
  /** Flakes at least this near (0 far, 1 near) can land; the far ones never do. */
  landDepth: 0.35,
  /** The chance that a near flake crossing an element's top lands on it. */
  landChance: 0.45,
  /** How much snow one landed flake adds, times its own area. */
  flakeVolume: 3,
  /** A snowball's fall (px/s²). */
  gravity: 1500,
  /** A snowball's radius when grown (px). */
  ballRadius: 12,
  /** How long a ball takes to grow at the pointer, and to melt (ms). */
  ballGrowMs: 220,
  ballMeltMs: 1600,
  /** Balls on screen at once; a press beyond this makes none. */
  maxBalls: 8,
  /** A pile's highest point (px), so it never covers what is above… */
  pileMaxHeight: 40,
  /** …and never more than this share of its element's own height (a button gets less). */
  pileHeightShare: 0.45,
  /** Settling: how far each column moves to its neighbours' mean, per frame at 60 fps (0–1). */
  smoothing: 0.08,
  /** How far round the pointer the snow is brushed off (px). */
  sweepRadius: 14,
  /** How far round the mouse the falling flakes feel it (px). */
  pushRadius: 110,
  /** How hard it pushes them away (px/s²), and how much of its own speed they take (per second). */
  pushForce: 1600,
  pushDrag: 5,
  /** How soon a pushed flake is falling as before (per second), and the fastest it is thrown (px/s). */
  pushFade: 2.2,
  pushMaxSpeed: 420,
  /** Bits of brushed-off snow in the air at most, and their fall (px/s²). */
  maxBits: 240,
  bitGravity: 900,
  /** The snow; its shade low down, for volume; the faint line round a flake that keeps it visible on the site's light sand; a pile's and a ball's soft shadow. */
  color: "#ffffff",
  shade: "#dfe6e4",
  edgeColor: "rgba(16, 56, 56, 0.22)",
  shadow: "rgba(12, 44, 44, 0.28)",
  /** Over the header (10) and the page; under the welcome pill (40) and dialogs (50). */
  zIndex: 30,
  /** Retina without paying for 3× screens. */
  maxPixelRatio: 2,
  /** A tap: let go within this distance (px) and time (ms) of the touch. */
  tapSlop: 10,
  tapMs: 350,
};

type Flake = {
  x: number;
  y: number;
  drawX: number;
  r: number;
  vy: number;
  sway: number;
  phase: number;
  spin: number;
  alpha: number;
  near: boolean;
  /** What the mouse has thrown it with (px/s), on top of its fall. */
  gx: number;
  gy: number;
};

/** The snow on one element. */
type Heap = {
  el: Element;
  pile: Float32Array;
  ceiling: Float32Array;
  base: Float32Array;
  scratch: Float32Array;
  left: number;
  top: number;
  maxHeight: number;
  radii: [number, number];
  /** Its opacity on screen (its own times its ancestors'). */
  alpha: number;
  /** On screen, with room above it, and not faded out. */
  live: boolean;
  peak: number;
};

type Ball = {
  x: number;
  y: number;
  r: number;
  size: number;
  vy: number;
  stage: "grow" | "fall" | "melt";
  ms: number;
  heap: Heap | null;
};

type Bit = { x: number; y: number; vx: number; vy: number; r: number };

type Point = { x: number; y: number; t: number };

/** Where the mouse is and how fast it goes (px/s). */
type Mouse = { x: number; y: number; vx: number; vy: number; t: number };

export type SnowOptions = {
  /** The window to draw in; a test hands over a fake one. */
  host?: Window & typeof globalThis;
  /** The source of chance; a test hands over a fixed one. */
  random?: () => number;
};

const TAU = Math.PI * 2;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Frames between two looks at the elements while nothing moves (twice a second). */
const MEASURE_EVERY = 30;
/** Frames to keep looking after a scroll or a resize (the page's own scroll animations run a frame or two behind). */
const MEASURE_AFTER_SCROLL = 12;
/** Two pointer positions further apart in time than this are not one stroke. */
const STROKE_GAP_MS = 120;

let running: (() => void) | null = null;

/** Stops the snow if it is running: removes its canvas, listeners and loop. */
export function stopSnow() {
  running?.();
}

/** Starts the snow; returns what stops it. */
export function startSnow({
  host = window,
  random = Math.random,
}: SnowOptions = {}): () => void {
  if (running) return running;
  const doc = host.document;
  const motion =
    typeof host.matchMedia === "function"
      ? host.matchMedia(REDUCED_MOTION_QUERY)
      : null;
  if (motion?.matches) return () => {};

  const canvas = doc.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return () => {};
  const pen: CanvasRenderingContext2D = context;
  canvas.setAttribute("aria-hidden", "true");
  Object.assign(canvas.style, {
    position: "fixed",
    top: "0",
    left: "0",
    width: "100%",
    height: "100%",
    pointerEvents: "none",
    zIndex: String(SNOW.zIndex),
    opacity: "0",
    transition: "opacity 1.2s ease-out",
  });
  doc.body.appendChild(canvas);

  let width = 0;
  let height = 0;
  const flakes: Flake[] = [];
  const balls: Ball[] = [];
  const bits: Bit[] = [];
  const heaps: Heap[] = [];
  const trail: Point[] = [];
  let lastPoint: Point | null = null;
  let mouse: Mouse | null = null;
  let measureFrames = MEASURE_AFTER_SCROLL;
  let frameCount = 0;
  let raf = 0;
  let last = -1;
  let shown = false;
  let stopped = false;
  let tap: { id: number; x: number; y: number; at: number } | null = null;

  function makeFlake(flake: Partial<Flake>, scatter: boolean) {
    const depth = random();
    const r = lerp(SNOW.flakeRadius[0], SNOW.flakeRadius[1], depth);
    const f = flake as Flake;
    f.r = r;
    f.vy =
      lerp(SNOW.flakeSpeed[0], SNOW.flakeSpeed[1], depth) *
      (0.85 + random() * 0.3);
    f.sway = lerp(SNOW.flakeSway[0], SNOW.flakeSway[1], random());
    f.phase = random() * TAU;
    f.spin = 0.6 + random() * 1.2;
    f.alpha = 0.55 + depth * 0.45;
    f.near = depth >= SNOW.landDepth;
    f.x = random() * (width + 40) - 20;
    f.y = scatter ? random() * height : -r - random() * 40;
    f.drawX = f.x;
    f.gx = 0;
    f.gy = 0;
    return f;
  }

  function resize() {
    const root = doc.documentElement;
    width = root.clientWidth || host.innerWidth;
    height = root.clientHeight || host.innerHeight;
    const ratio = Math.min(SNOW.maxPixelRatio, host.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    const wanted =
      width <= SNOW.mobileMaxWidth ? SNOW.flakesMobile : SNOW.flakesDesktop;
    while (flakes.length < wanted) flakes.push(makeFlake({}, true));
    flakes.length = wanted;
    measureFrames = MEASURE_AFTER_SCROLL;
  }

  /** Its opacity on screen: its own times every ancestor's; 0 if hidden. */
  function opacityOf(el: Element) {
    let alpha = 1;
    for (
      let node: Element | null = el;
      node && node !== doc.body;
      node = node.parentElement
    ) {
      const style = host.getComputedStyle(node);
      if (style.visibility === "hidden" || style.display === "none") return 0;
      const own = Number.parseFloat(style.opacity);
      if (!Number.isNaN(own)) alpha *= own;
      if (alpha <= 0.01) return 0;
    }
    return alpha;
  }

  function measure(heap: Heap) {
    const rect = heap.el.getBoundingClientRect();
    const columns = Math.round(rect.width);
    heap.alpha = opacityOf(heap.el);
    heap.live =
      columns >= 2 &&
      rect.top >= 1 &&
      rect.top < height &&
      rect.bottom > 0 &&
      heap.alpha > 0.05;
    if (columns < 2) return;
    // CSS shrinks a radius that does not fit: a pill's is half its height.
    const style = host.getComputedStyle(heap.el);
    const fits = Math.min(columns / 2, rect.height / 2);
    const left = Math.min(
      fits,
      Number.parseFloat(style.borderTopLeftRadius) || 0,
    );
    const right = Math.min(
      fits,
      Number.parseFloat(style.borderTopRightRadius) || 0,
    );
    const maxHeight = Math.min(
      SNOW.pileMaxHeight,
      rect.height * SNOW.pileHeightShare,
    );
    if (
      columns !== heap.pile.length ||
      left !== heap.radii[0] ||
      right !== heap.radii[1] ||
      maxHeight !== heap.maxHeight
    ) {
      if (columns !== heap.pile.length) {
        heap.pile = rescalePile(heap.pile, columns);
        heap.scratch = createPile(columns);
      }
      const edge = defaultEdge(columns);
      heap.ceiling = createCeiling(
        columns,
        maxHeight,
        Math.max(edge, left),
        Math.max(edge, right),
      );
      heap.base = createBase(columns, left, right);
      heap.radii = [left, right];
      heap.maxHeight = maxHeight;
    }
    heap.left = rect.left;
    heap.top = rect.top;
  }

  /** Finds the elements again (a page change brings others) and measures each. */
  function measureAll() {
    const found = Array.from(doc.querySelectorAll(SNOW.targetSelector));
    for (let i = heaps.length - 1; i >= 0; i--) {
      if (!found.includes(heaps[i].el)) heaps.splice(i, 1);
    }
    for (const el of found) {
      let heap = heaps.find((h) => h.el === el);
      if (!heap) {
        heap = {
          el,
          pile: createPile(1),
          ceiling: createPile(1),
          base: createPile(1),
          scratch: createPile(1),
          left: 0,
          top: 0,
          maxHeight: -1,
          radii: [-1, -1],
          alpha: 0,
          live: false,
          peak: 0,
        };
        heaps.push(heap);
      }
      measure(heap);
    }
  }

  /** The top of the snow on `heap` at `column` (on the screen). */
  function snowTop(heap: Heap, column: number) {
    return heap.top + heightAt(heap.base, column) - heightAt(heap.pile, column);
  }

  /** The element whose snow something at `x` crosses going from `before` to `after` (screen y), if any. */
  function crossing(x: number, before: number, after: number) {
    for (const heap of heaps) {
      if (!heap.live || heap.alpha < 0.5) continue;
      const column = x - heap.left;
      if (column < 0 || column > heap.pile.length - 1) continue;
      const top = snowTop(heap, column);
      if (before <= top + 1 && after >= top) return { heap, column, top };
    }
    return null;
  }

  function throwBall(x: number, y: number) {
    if (balls.length >= SNOW.maxBalls) return;
    balls.push({
      x,
      y,
      r: 0,
      size: SNOW.ballRadius * (0.85 + random() * 0.3),
      vy: 0,
      stage: "grow",
      ms: 0,
      heap: null,
    });
  }

  /** What the pointer knocks off at one point falls away in bits. */
  function sweepAt(x: number, y: number, vx: number) {
    const reach = SNOW.sweepRadius;
    for (const heap of heaps) {
      if (!heap.live) continue;
      const column = x - heap.left;
      if (column < -reach || column > heap.pile.length - 1 + reach) continue;
      if (y < heap.top - heap.maxHeight - reach) continue;
      if (y > heap.top + Math.max(heap.radii[0], heap.radii[1]) + reach) {
        continue;
      }
      const removed = sweepDisk(
        heap.pile,
        heap.base,
        heap.top,
        column,
        y,
        reach,
      );
      const count = Math.min(8, Math.ceil(removed / 20));
      for (let n = 0; n < count && bits.length < SNOW.maxBits; n++) {
        bits.push({
          x: x + (random() - 0.5) * reach,
          y: y - random() * reach * 0.6,
          vx: vx * 0.3 + (random() - 0.5) * 90,
          vy: -30 - random() * 90,
          r: 0.8 + random() * 1.8,
        });
      }
    }
  }

  /** The pointer's path since the last frame, swept in steps of half its reach. */
  function sweepTrail() {
    for (const point of trail) {
      const from = lastPoint;
      if (!from || point.t - from.t > STROKE_GAP_MS) {
        sweepAt(point.x, point.y, 0);
      } else {
        const dx = point.x - from.x;
        const dy = point.y - from.y;
        const steps = Math.max(
          1,
          Math.ceil(Math.hypot(dx, dy) / (SNOW.sweepRadius / 2)),
        );
        const vx = dx / Math.max(0.001, (point.t - from.t) / 1000);
        for (let k = 1; k <= steps; k++) {
          sweepAt(from.x + (dx * k) / steps, from.y + (dy * k) / steps, vx);
        }
      }
      lastPoint = point;
    }
    trail.length = 0;
  }

  /** The mouse pushes the flakes round it; what it threw them with fades. */
  function pushFlake(f: Flake, dt: number) {
    if (mouse) {
      const [ax, ay] = pushFrom(
        f.drawX - mouse.x,
        f.y - mouse.y,
        mouse.vx,
        mouse.vy,
        SNOW.pushRadius,
        SNOW.pushForce,
        SNOW.pushDrag,
        dt,
      );
      f.gx += ax;
      f.gy += ay;
    }
    if (f.gx === 0 && f.gy === 0) return;
    const speed = Math.hypot(f.gx, f.gy);
    const kept =
      Math.exp(-SNOW.pushFade * dt) * Math.min(1, SNOW.pushMaxSpeed / speed);
    f.gx *= kept;
    f.gy *= kept;
    f.x += f.gx * dt;
    f.y += f.gy * dt;
  }

  function step(dt: number) {
    for (const f of flakes) {
      const before = f.y + f.r * 0.5;
      f.phase += f.spin * dt;
      pushFlake(f, dt);
      f.x += SNOW.wind * dt;
      f.y += f.vy * dt;
      if (f.x > width + 30) f.x -= width + 60;
      else if (f.x < -30) f.x += width + 60;
      f.drawX = f.x + Math.sin(f.phase) * f.sway;
      if (f.near) {
        const hit = crossing(f.drawX, before, f.y + f.r * 0.5);
        if (hit && random() < SNOW.landChance) {
          depositBell(
            hit.heap.pile,
            hit.heap.ceiling,
            hit.column,
            Math.PI * f.r * f.r * SNOW.flakeVolume,
            f.r * (1.5 + random() * 2.5),
          );
          makeFlake(f, false);
          continue;
        }
      }
      if (f.y - f.r > height) makeFlake(f, false);
    }

    for (let i = balls.length - 1; i >= 0; i--) {
      const b = balls[i];
      b.ms += dt * 1000;
      if (b.stage === "grow") {
        const p = Math.min(1, b.ms / SNOW.ballGrowMs);
        b.r = b.size * (1 - Math.pow(1 - p, 3));
        if (p >= 1) {
          b.stage = "fall";
          b.ms = 0;
        }
      } else if (b.stage === "fall") {
        const before = b.y + b.r;
        b.vy += SNOW.gravity * dt;
        b.y += b.vy * dt;
        const hit = crossing(b.x, before, b.y + b.r);
        if (hit) {
          b.stage = "melt";
          b.ms = 0;
          b.heap = hit.heap;
          b.y = hit.top - b.r * 0.7;
        } else if (b.y - b.r > height) {
          balls.splice(i, 1);
        }
      } else {
        // Its area shrinks evenly, and what it loses goes into the pile.
        const p = Math.min(1, b.ms / SNOW.ballMeltMs);
        const r = b.size * Math.sqrt(1 - p);
        const heap = b.heap;
        if (!heap || !heaps.includes(heap)) {
          balls.splice(i, 1);
          continue;
        }
        const column = b.x - heap.left;
        if (heap.live) {
          depositBell(
            heap.pile,
            heap.ceiling,
            column,
            Math.PI * (b.r * b.r - r * r),
            Math.max(4, b.size * 0.9),
          );
        }
        b.y = snowTop(heap, column) - r * 0.7;
        b.r = r;
        if (p >= 1) balls.splice(i, 1);
      }
    }

    for (let i = bits.length - 1; i >= 0; i--) {
      const bit = bits[i];
      bit.vy += SNOW.bitGravity * dt;
      bit.vx *= Math.max(0, 1 - 1.5 * dt);
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      if (bit.y - bit.r > height) bits.splice(i, 1);
    }

    // Between two moves the mouse is still: its speed is gone in an instant.
    if (mouse) {
      const slowed = Math.exp(-12 * dt);
      mouse.vx *= slowed;
      mouse.vy *= slowed;
    }

    const settle = settleFactor(SNOW.smoothing, dt);
    for (const heap of heaps) {
      heap.peak = settlePile(heap.pile, heap.ceiling, settle, heap.scratch);
    }
  }

  function drawHeap(heap: Heap) {
    const c = pen;
    const { pile, base, left, top } = heap;
    const end = pile.length - 1;
    c.save();
    c.globalAlpha = heap.alpha;
    const shade = c.createLinearGradient(
      0,
      top - heap.maxHeight,
      0,
      top + Math.max(heap.radii[0], heap.radii[1], 2),
    );
    shade.addColorStop(0, SNOW.color);
    shade.addColorStop(0.55, SNOW.color);
    shade.addColorStop(1, SNOW.shade);
    c.fillStyle = shade;
    c.shadowColor = SNOW.shadow;
    c.shadowBlur = 6;
    c.shadowOffsetY = 1;
    c.beginPath();
    // The snow's top, left to right…
    c.moveTo(left, top + base[0] - pile[0]);
    for (let i = 2; i < end; i += 2)
      c.lineTo(left + i, top + base[i] - pile[i]);
    c.lineTo(left + end, top + base[end] - pile[end]);
    // …and back along the element's edge, round its corners, half a pixel
    // into it so no seam shows between the two.
    for (let i = end; i > 0; i -= 2) c.lineTo(left + i, top + base[i] + 0.5);
    c.lineTo(left, top + base[0] + 0.5);
    c.closePath();
    c.fill();
    c.restore();
  }

  function draw() {
    const c = pen;
    c.clearRect(0, 0, width, height);

    for (const heap of heaps) {
      if (heap.live && heap.peak > 0.2) drawHeap(heap);
    }

    c.fillStyle = SNOW.color;
    c.strokeStyle = SNOW.edgeColor;
    c.lineWidth = 0.6;
    for (const f of flakes) {
      if (f.y < -f.r) continue;
      c.globalAlpha = f.alpha;
      c.beginPath();
      c.arc(f.drawX, f.y, f.r, 0, TAU);
      c.fill();
      if (f.r > 1.4) c.stroke();
    }
    c.globalAlpha = 0.95;
    for (const bit of bits) {
      c.beginPath();
      c.arc(bit.x, bit.y, bit.r, 0, TAU);
      c.fill();
    }
    c.globalAlpha = 1;

    for (const b of balls) {
      if (b.r < 0.5) continue;
      c.save();
      const shade = c.createRadialGradient(
        b.x - b.r * 0.35,
        b.y - b.r * 0.35,
        b.r * 0.1,
        b.x,
        b.y,
        b.r,
      );
      shade.addColorStop(0, SNOW.color);
      shade.addColorStop(1, SNOW.shade);
      c.fillStyle = shade;
      c.shadowColor = SNOW.shadow;
      c.shadowBlur = 4;
      c.shadowOffsetY = 1;
      c.beginPath();
      c.arc(b.x, b.y, b.r, 0, TAU);
      c.fill();
      c.restore();
    }
  }

  function frame(now: number) {
    raf = 0;
    if (stopped) return;
    const dt = last < 0 ? 0 : Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (measureFrames > 0 || frameCount % MEASURE_EVERY === 0) {
      measureAll();
      if (measureFrames > 0) measureFrames--;
    }
    frameCount++;
    sweepTrail();
    step(dt);
    draw();
    if (!shown) {
      shown = true;
      canvas.style.opacity = "1";
    }
    raf = host.requestAnimationFrame(frame);
  }

  function play() {
    if (raf || stopped) return;
    last = -1;
    raf = host.requestAnimationFrame(frame);
  }

  function pause() {
    if (raf) host.cancelAnimationFrame(raf);
    raf = 0;
  }

  const onVisibility = () => {
    if (doc.visibilityState === "hidden") pause();
    else play();
  };
  const onResize = () => resize();
  const onScroll = () => {
    measureFrames = MEASURE_AFTER_SCROLL;
  };
  const onPointerMove = (event: PointerEvent) => {
    if (trail.length < 64) {
      trail.push({ x: event.clientX, y: event.clientY, t: event.timeStamp });
    }
    if (event.pointerType !== "mouse") return;
    const { clientX: x, clientY: y, timeStamp: t } = event;
    const elapsed = mouse ? t - mouse.t : 0;
    if (!mouse || elapsed > STROKE_GAP_MS) {
      mouse = { x, y, vx: 0, vy: 0, t };
    } else if (elapsed > 0) {
      const vx = ((x - mouse.x) / elapsed) * 1000;
      const vy = ((y - mouse.y) / elapsed) * 1000;
      mouse = { x, y, vx, vy, t };
    }
  };
  /** The mouse left the window: it pushes nothing from where it was. */
  const onPointerOut = (event: PointerEvent) => {
    if (event.relatedTarget === null) mouse = null;
  };
  const onPointerDown = (event: PointerEvent) => {
    if (!event.isPrimary) return;
    if (event.pointerType === "touch") {
      tap = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        at: event.timeStamp,
      };
      return;
    }
    if (event.button === 0) throwBall(event.clientX, event.clientY);
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!tap || event.pointerId !== tap.id) return;
    const moved = Math.hypot(event.clientX - tap.x, event.clientY - tap.y);
    if (moved <= SNOW.tapSlop && event.timeStamp - tap.at <= SNOW.tapMs) {
      throwBall(tap.x, tap.y);
    }
    tap = null;
  };
  const onPointerCancel = (event: PointerEvent) => {
    if (tap && event.pointerId === tap.id) tap = null;
  };
  const onMotion = (event: MediaQueryListEvent) => {
    if (event.matches) stop();
  };

  const passive = { passive: true } as const;
  host.addEventListener("resize", onResize, passive);
  host.addEventListener("scroll", onScroll, passive);
  host.addEventListener("pointermove", onPointerMove, passive);
  host.addEventListener("pointerout", onPointerOut, passive);
  host.addEventListener("pointerdown", onPointerDown, passive);
  host.addEventListener("pointerup", onPointerUp, passive);
  host.addEventListener("pointercancel", onPointerCancel, passive);
  doc.addEventListener("visibilitychange", onVisibility);
  motion?.addEventListener?.("change", onMotion);

  function stop() {
    if (stopped) return;
    stopped = true;
    pause();
    host.removeEventListener("resize", onResize);
    host.removeEventListener("scroll", onScroll);
    host.removeEventListener("pointermove", onPointerMove);
    host.removeEventListener("pointerout", onPointerOut);
    host.removeEventListener("pointerdown", onPointerDown);
    host.removeEventListener("pointerup", onPointerUp);
    host.removeEventListener("pointercancel", onPointerCancel);
    doc.removeEventListener("visibilitychange", onVisibility);
    motion?.removeEventListener?.("change", onMotion);
    canvas.remove();
    if (running === stop) running = null;
  }

  running = stop;
  resize();
  if (doc.visibilityState !== "hidden") play();
  return stop;
}
