/**
 * The snow that piles up on top of an element: PURE, no browser in here, so a
 * test can run it frame by frame.
 *
 * The pile is a heightmap: one number per CSS pixel of the element's width,
 * the height of the snow standing on that column. Everything that lands adds a
 * bell-shaped bump to it (never a rectangle, so it never looks like bricks),
 * and every frame each column moves a little towards the mean of its two
 * neighbours, which is what makes the peaks slump sideways into soft mounds.
 *
 * Each column has a ceiling (`createCeiling`): the maximum height in the
 * middle, so the pile never covers what is above the element, falling to
 * nothing at both ends along a quarter circle, so the pile has rounded ends
 * instead of cliffs. What would stand above it is lost, the way snow slides
 * off a full roof.
 */

/** An empty pile for an element `width` CSS pixels wide (at least one column). */
export function createPile(width: number): Float32Array {
  return new Float32Array(Math.max(1, Math.round(width)));
}

/**
 * The ceiling of each column of a pile `width` columns wide: `maxHeight` in the
 * middle, and a quarter circle at each end, `leftEdge` and `rightEdge` columns
 * long (by default a twentieth of the width, at least 8 columns; never more
 * than half the pile).
 */
export function createCeiling(
  width: number,
  maxHeight: number,
  leftEdge = defaultEdge(width),
  rightEdge = leftEdge,
): Float32Array {
  const ceiling = createPile(width);
  const n = ceiling.length;
  const left = Math.min(n / 2, Math.max(1, leftEdge));
  const right = Math.min(n / 2, Math.max(1, rightEdge));
  for (let i = 0; i < n; i++) {
    const fromLeft = i + 0.5;
    const fromRight = n - i - 0.5;
    const u = Math.max(
      fromLeft >= left ? 0 : 1 - fromLeft / left,
      fromRight >= right ? 0 : 1 - fromRight / right,
    );
    ceiling[i] = maxHeight * Math.sqrt(Math.max(0, 1 - u * u));
  }
  return ceiling;
}

/** A twentieth of the width, at least 8 columns. */
export function defaultEdge(width: number) {
  return Math.max(8, width * 0.05);
}

/**
 * How far below the element's top line its top edge is at each column: zero
 * along the straight part, and the curve of its rounded top corners at the
 * ends (`leftRadius`, `rightRadius`, in CSS px; each no more than half the
 * width). The snow sits on THIS line, so on a rounded card or a pill button it
 * follows the corners down instead of standing square over them.
 */
export function createBase(
  width: number,
  leftRadius: number,
  rightRadius: number,
): Float32Array {
  const base = createPile(width);
  const n = base.length;
  const corner = (r: number, fromEnd: number) => {
    if (!(r > 0) || fromEnd >= r) return 0;
    const d = r - fromEnd;
    return r - Math.sqrt(Math.max(0, r * r - d * d));
  };
  const left = Math.min(n / 2, Math.max(0, leftRadius));
  const right = Math.min(n / 2, Math.max(0, rightRadius));
  for (let i = 0; i < n; i++) {
    base[i] = Math.max(corner(left, i + 0.5), corner(right, n - i - 0.5));
  }
  return base;
}

/**
 * The same pile stretched or squeezed to a new width, so the snow that has
 * built up survives a resize: each new column reads the old pile at the same
 * fraction of the width (linear interpolation). The heights are kept, not the
 * amount of snow: a pile on a narrower element looks the same, only narrower.
 */
export function rescalePile(pile: Float32Array, width: number): Float32Array {
  const next = createPile(width);
  if (pile.length === next.length) {
    next.set(pile);
    return next;
  }
  if (pile.length === 1) {
    next.fill(pile[0]);
    return next;
  }
  const scale = (pile.length - 1) / Math.max(1, next.length - 1);
  for (let i = 0; i < next.length; i++) {
    const at = i * scale;
    const left = Math.floor(at);
    const right = Math.min(pile.length - 1, left + 1);
    const t = at - left;
    next[i] = pile[left] * (1 - t) + pile[right] * t;
  }
  return next;
}

/**
 * Lays `area` square pixels of snow on the pile as a bell (a Gaussian of
 * spread `sigma` columns) centred on column `center`. The bell's height is
 * chosen so the bump holds `area` (area = height × sigma × √(2π)); no column
 * goes above its ceiling.
 */
export function depositBell(
  pile: Float32Array,
  ceiling: Float32Array,
  center: number,
  area: number,
  sigma: number,
) {
  if (!(area > 0) || !(sigma > 0)) return;
  const peak = area / (sigma * Math.sqrt(2 * Math.PI));
  const reach = Math.ceil(sigma * 3);
  const from = Math.max(0, Math.floor(center - reach));
  const to = Math.min(pile.length - 1, Math.ceil(center + reach));
  for (let i = from; i <= to; i++) {
    const d = i - center;
    const raised = pile[i] + peak * Math.exp(-(d * d) / (2 * sigma * sigma));
    pile[i] = Math.min(raised, ceiling[i] ?? 0);
  }
}

/**
 * One step of settling: every column moves `factor` of the way towards the mean
 * of its two neighbours (beyond the ends there is no snow, so a little slides
 * off them), and stays under its ceiling. Computed from a copy, so the result
 * does not depend on the order the columns are visited in; `scratch` is that
 * copy's buffer, handed in so a frame allocates nothing. `factor` is between 0
 * (nothing moves) and 1. Returns the highest column, so the caller knows
 * whether there is any snow to draw.
 */
export function settlePile(
  pile: Float32Array,
  ceiling: Float32Array,
  factor: number,
  scratch: Float32Array,
) {
  const k = Math.min(1, Math.max(0, factor));
  const copy =
    scratch.length >= pile.length ? scratch : createPile(pile.length);
  copy.set(pile);
  const last = pile.length - 1;
  let peak = 0;
  for (let i = 0; i <= last; i++) {
    const left = i > 0 ? copy[i - 1] : 0;
    const right = i < last ? copy[i + 1] : 0;
    const settled = copy[i] + k * ((left + right) / 2 - copy[i]);
    pile[i] = Math.min(settled, ceiling[i] ?? 0);
    if (pile[i] > peak) peak = pile[i];
  }
  return peak;
}

/**
 * The settling factor for a frame `dt` seconds long, so the snow slumps at the
 * same pace at 30, 60 or 120 frames a second: `perFrame` is the factor of one
 * frame at 60.
 */
export function settleFactor(perFrame: number, dt: number) {
  return 1 - Math.pow(1 - Math.min(1, Math.max(0, perFrame)), dt * 60);
}

/** The snow's height at `x` CSS pixels from the element's left edge (0 outside it). */
export function heightAt(pile: Float32Array, x: number) {
  if (!(x >= 0) || x > pile.length - 1) return 0;
  const left = Math.floor(x);
  const right = Math.min(pile.length - 1, left + 1);
  const t = x - left;
  return pile[left] * (1 - t) + pile[right] * t;
}

/** The pile's whole amount of snow, in square pixels (one per column). */
export function pileArea(pile: Float32Array) {
  let sum = 0;
  for (let i = 0; i < pile.length; i++) sum += pile[i];
  return sum;
}

/**
 * A disk of `radius` px at (`column`, `y`) passing through the pile: the snow it
 * touches, and all the snow above it in that column, is knocked off (a
 * heightmap cannot hold an overhang). What lies below the disk stays. `top` is
 * the element's top line on the screen and `base` its corners (`createBase`).
 * A disk that only touches the element under its snow removes nothing.
 * Returns how much snow came off, in square pixels.
 */
export function sweepDisk(
  pile: Float32Array,
  base: Float32Array,
  top: number,
  column: number,
  y: number,
  radius: number,
) {
  let removed = 0;
  const from = Math.max(0, Math.ceil(column - radius));
  const to = Math.min(pile.length - 1, Math.floor(column + radius));
  for (let i = from; i <= to; i++) {
    const h = pile[i];
    if (!(h > 0)) continue;
    const dx = i - column;
    const reach = Math.sqrt(Math.max(0, radius * radius - dx * dx));
    const floor = top + (base[i] ?? 0);
    if (y - reach >= floor || y + reach <= floor - h) continue;
    const kept = Math.max(0, floor - (y + reach));
    if (kept < h) {
      removed += h - kept;
      pile[i] = kept;
    }
  }
  return removed;
}

/**
 * How the pointer moves a flake: the change of its velocity (px/s) in `dt`
 * seconds, for a flake `dx`, `dy` px away from a pointer moving at `vx`, `vy`.
 * It is pushed straight away from the pointer, a little when that is still and
 * more the faster it goes, and carried along with it. Nothing at `radius` or
 * beyond, and stronger the closer (squared, so the edge is not felt).
 */
export function pushFrom(
  dx: number,
  dy: number,
  vx: number,
  vy: number,
  radius: number,
  push: number,
  drag: number,
  dt: number,
): [number, number] {
  const distance = Math.hypot(dx, dy);
  if (distance >= radius) return [0, 0];
  const near = (1 - distance / radius) ** 2;
  const speed = Math.hypot(vx, vy);
  const away =
    (push * near * (0.3 + 0.7 * Math.min(1, speed / 600)) * dt) /
    Math.max(1, distance);
  const along = drag * near * dt;
  return [dx * away + vx * along, dy * away + vy * along];
}
