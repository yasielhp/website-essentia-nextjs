import {
  createCeiling,
  createPile,
  depositBell,
  heightAt,
  rescalePile,
  settleFactor,
  settlePile,
} from "./physics";
import { REDUCED_MOTION_QUERY } from "./season";

/**
 * The winter snow of the public site: one canvas over the whole window, in
 * plain JavaScript (no GSAP here: it is a particle simulation, not a tween).
 *
 *  - Flakes fall all the time, each at its own size, speed and sway.
 *  - The NEAR ones (the bigger, faster share, `stickShare`) land on the top
 *    edge of the element marked `data-snow-target` (the floating header on a
 *    wide screen) and build up a pile there; the far ones fall past it, so the
 *    middle of the page keeps its snow.
 *  - A press anywhere makes a snowball at the pointer: it grows for an
 *    instant, then drops. On the element it rests on the pile and melts into
 *    it, adding its snow; anywhere else it falls out of the window.
 *
 * The canvas takes no pointer events, and the press is only listened to
 * (passive, never `preventDefault` nor `stopPropagation`), so every link and
 * button works exactly as without it. A touch makes its ball when it is let
 * go as a TAP: a touch that turns into a scroll is cancelled by the browser
 * and makes none, or every scroll on a phone would throw one.
 *
 * Where the element's top is not on screen with room above it (on a phone the
 * header is flush with the top of the window), nothing lands: the flakes and
 * the balls only fall. The pile is kept meanwhile, and stretched or squeezed
 * when the element changes width.
 *
 * `startSnow` starts it (once: a second call returns the first one's stop) and
 * returns what stops it; `stopSnow` stops whatever is running. Stopping removes
 * the canvas, every listener and the frame loop. It does not start under
 * reduced motion, and stops if the visitor asks for it while it runs.
 */
export const SNOW = {
  /** The element the snow piles up on. */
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
  /** The share of flakes near enough to land on the element (0–1). */
  stickShare: 0.4,
  /** How much snow one landed flake adds, times its own area. */
  flakeVolume: 2.2,
  /** A snowball's fall (px/s²). */
  gravity: 1500,
  /** A snowball's radius when grown (px). */
  ballRadius: 12,
  /** How long a ball takes to grow at the pointer, and to melt (ms). */
  ballGrowMs: 220,
  ballMeltMs: 1600,
  /** Balls on screen at once; a press beyond this makes none. */
  maxBalls: 8,
  /** The pile's highest point (px), so it never covers what is above. */
  pileMaxHeight: 40,
  /** Settling: how far each column moves to its neighbours' mean, per frame at 60 fps (0–1). */
  smoothing: 0.08,
  /** The snow, and the faint line round it that keeps it visible on the site's light sand. */
  color: "#ffffff",
  edgeColor: "rgba(16, 56, 56, 0.22)",
  /** The inside of a ball, for its roundness. */
  ballShade: "#dfe6e4",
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
  sticky: boolean;
};

type Ball = {
  x: number;
  y: number;
  r: number;
  size: number;
  vy: number;
  stage: "grow" | "fall" | "melt";
  ms: number;
};

type Surface = { left: number; top: number; width: number };

export type SnowOptions = {
  /** The window to draw in; a test hands over a fake one. */
  host?: Window & typeof globalThis;
  /** The source of chance; a test hands over a fixed one. */
  random?: () => number;
};

const TAU = Math.PI * 2;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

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
  let pile = createPile(1);
  let ceiling = createCeiling(1, SNOW.pileMaxHeight);
  let scratch = createPile(1);
  let peak = 0;
  let surface: Surface | null = null;
  let target: Element | null = null;
  let measureDue = true;
  let raf = 0;
  let last = -1;
  let shown = false;
  let stopped = false;
  let tap: { id: number; x: number; y: number; at: number } | null = null;

  const observer =
    typeof host.ResizeObserver === "function"
      ? new host.ResizeObserver(() => {
          measureDue = true;
        })
      : null;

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
    f.sticky = depth >= 1 - SNOW.stickShare;
    f.x = random() * (width + 40) - 20;
    f.y = scatter ? random() * height : -r - random() * 40;
    f.drawX = f.x;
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
    measureDue = true;
  }

  function measure() {
    measureDue = false;
    if (!target || !target.isConnected) {
      if (target) observer?.unobserve(target);
      target = doc.querySelector(SNOW.targetSelector);
      if (target) observer?.observe(target);
    }
    if (!target) {
      surface = null;
      return;
    }
    const rect = target.getBoundingClientRect();
    const columns = Math.round(rect.width);
    if (columns < 2 || rect.top < 1 || rect.top >= height || rect.bottom <= 0) {
      surface = null;
      return;
    }
    if (columns !== pile.length) {
      pile = rescalePile(pile, columns);
      ceiling = createCeiling(columns, SNOW.pileMaxHeight);
      scratch = createPile(columns);
    }
    surface = { left: rect.left, top: rect.top, width: columns };
  }

  /** The pile's top at `x` on the window, or null where nothing can land. */
  function landingAt(x: number) {
    if (!surface) return null;
    const column = x - surface.left;
    if (column < 0 || column > surface.width - 1) return null;
    return { column, top: surface.top - heightAt(pile, column) };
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
    });
  }

  function step(dt: number) {
    for (const f of flakes) {
      const before = f.y + f.r * 0.5;
      f.phase += f.spin * dt;
      f.x += SNOW.wind * dt;
      f.y += f.vy * dt;
      if (f.x > width + 30) f.x -= width + 60;
      else if (f.x < -30) f.x += width + 60;
      f.drawX = f.x + Math.sin(f.phase) * f.sway;
      if (f.sticky) {
        const land = landingAt(f.drawX);
        if (land && before <= land.top + 1 && f.y + f.r * 0.5 >= land.top) {
          depositBell(
            pile,
            ceiling,
            land.column,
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
        const land = landingAt(b.x);
        if (land && before <= land.top + 1 && b.y + b.r >= land.top) {
          b.stage = "melt";
          b.ms = 0;
          b.y = land.top - b.r * 0.7;
        } else if (b.y - b.r > height) {
          balls.splice(i, 1);
        }
      } else {
        // Its area shrinks evenly, and what it loses goes into the pile.
        const p = Math.min(1, b.ms / SNOW.ballMeltMs);
        const r = b.size * Math.sqrt(1 - p);
        const land = landingAt(b.x);
        if (land) {
          depositBell(
            pile,
            ceiling,
            land.column,
            Math.PI * (b.r * b.r - r * r),
            Math.max(4, b.size * 0.9),
          );
          const after = landingAt(b.x);
          if (after) b.y = after.top - r * 0.7;
        }
        b.r = r;
        if (p >= 1) balls.splice(i, 1);
      }
    }

    peak = settlePile(pile, ceiling, settleFactor(SNOW.smoothing, dt), scratch);
  }

  function draw() {
    const c = pen;
    c.clearRect(0, 0, width, height);
    c.fillStyle = SNOW.color;
    c.strokeStyle = SNOW.edgeColor;

    if (surface && peak > 0.2) {
      const { left, top } = surface;
      const end = pile.length - 1;
      const profile = () => {
        c.moveTo(left, top - pile[0]);
        for (let i = 2; i < end; i += 2) c.lineTo(left + i, top - pile[i]);
        c.lineTo(left + end, top - pile[end]);
      };
      // One pixel into the element, so no seam shows between the two.
      c.beginPath();
      profile();
      c.lineTo(left + end, top + 1);
      c.lineTo(left, top + 1);
      c.closePath();
      c.fill();
      c.beginPath();
      profile();
      c.lineWidth = 1;
      c.stroke();
    }

    c.lineWidth = 0.6;
    for (const f of flakes) {
      if (f.y < -f.r) continue;
      c.globalAlpha = f.alpha;
      c.beginPath();
      c.arc(f.drawX, f.y, f.r, 0, TAU);
      c.fill();
      if (f.r > 1.4) c.stroke();
    }
    c.globalAlpha = 1;

    c.lineWidth = 1;
    for (const b of balls) {
      if (b.r < 0.5) continue;
      const shade = c.createRadialGradient(
        b.x - b.r * 0.35,
        b.y - b.r * 0.35,
        b.r * 0.1,
        b.x,
        b.y,
        b.r,
      );
      shade.addColorStop(0, SNOW.color);
      shade.addColorStop(1, SNOW.ballShade);
      c.fillStyle = shade;
      c.beginPath();
      c.arc(b.x, b.y, b.r, 0, TAU);
      c.fill();
      c.stroke();
    }
  }

  function frame(now: number) {
    raf = 0;
    if (stopped) return;
    const dt = last < 0 ? 0 : Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (measureDue) measure();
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
    measureDue = true;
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
    host.removeEventListener("pointerdown", onPointerDown);
    host.removeEventListener("pointerup", onPointerUp);
    host.removeEventListener("pointercancel", onPointerCancel);
    doc.removeEventListener("visibilitychange", onVisibility);
    motion?.removeEventListener?.("change", onMotion);
    observer?.disconnect();
    canvas.remove();
    if (running === stop) running = null;
  }

  running = stop;
  resize();
  if (doc.visibilityState !== "hidden") play();
  return stop;
}
