// Whole-number maths for the fight simulation.
//
// The simulation never uses fractions. Positions and speeds are stored in
// "units", where 1 screen pixel = FP units. Whole numbers behave the same on
// every computer, which online play and replays depend on.

/** Units per screen pixel. */
export const FP = 256;

/** Whole-number division that rounds toward zero. */
export function idiv(a: number, b: number): number {
  return Math.trunc(a / b);
}

/** Move `value` toward `target` by at most `step`. */
export function approach(value: number, target: number, step: number): number {
  if (value < target) return Math.min(value + step, target);
  return Math.max(value - step, target);
}

/** Whole-number square root, rounded down. */
export function isqrt(n: number): number {
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

/** Convert pixels to units. Only for constants and loading data. */
export function fromPx(pixels: number): number {
  return pixels * FP;
}

/** Convert units to whole pixels, for drawing. */
export function toPx(units: number): number {
  return Math.floor(units / FP);
}
