// One player's buttons for one tick, packed into a single whole number.

export const Btn = {
  Left: 1,
  Right: 2,
  Up: 4,
  Down: 8,
  Jump: 16,
  Attack: 32,
  Special: 64,
  Shield: 128,
} as const;

/** All button bits together. */
export const BTN_MASK = 255;

/** -1 for left, 1 for right, 0 for neither or both. */
export function axis(input: number): number {
  return (input & Btn.Right ? 1 : 0) - (input & Btn.Left ? 1 : 0);
}
