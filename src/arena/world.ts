// Small helpers that the arena rules and the computer fighters share: tiles,
// boxes, where the hands are, and the random numbers of a match.

import { FP } from '../sim/fixed';
import { COLS, HU, px, ROWS, Tile, TOPU, TU, type ArenaFighter, type ArenaItem, type ArenaState } from './types';
import { WEAPONS } from './weapons';

export interface Box {
  l: number;
  r: number;
  t: number;
  b: number;
}

export function tileAt(tiles: readonly number[], x: number, y: number): number {
  const col = Math.floor(x / TU);
  const row = Math.floor((y - TOPU) / TU);
  if (col < 0 || col >= COLS) return Tile.Solid;
  if (row < 0 || row >= ROWS) return Tile.Empty;
  return tiles[row * COLS + col];
}

export function solidAt(tiles: readonly number[], x: number, y: number): boolean {
  const t = tileAt(tiles, x, y);
  return t === Tile.Solid || t === Tile.Glass;
}

/** The next random number of the match, 0 to 65535. The same seed gives the same numbers. */
export function nextRandom(s: ArenaState): number {
  s.rng = (Math.imul(s.rng, 1664525) + 1013904223) >>> 0;
  return s.rng >>> 16;
}

/** A random whole number from 0 to n - 1. */
export function randInt(s: ArenaState, n: number): number {
  return n <= 1 ? 0 : nextRandom(s) % n;
}

/** A random whole number from lo to hi. */
export function randRange(s: ArenaState, lo: number, hi: number): number {
  return lo + randInt(s, hi - lo + 1);
}

/** True `percent` times out of 100. */
export function chance(s: ArenaState, percent: number): boolean {
  return randInt(s, 100) < percent;
}

export function sign(n: number): number {
  return n > 0 ? 1 : n < 0 ? -1 : 0;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function overlap(a: Box, b: Box): boolean {
  return a.l < b.r && a.r > b.l && a.t < b.b && a.b > b.t;
}

export function inBox(x: number, y: number, b: Box): boolean {
  return x > b.l && x < b.r && y > b.t && y < b.b;
}

export function itemById(s: ArenaState, id: number): ArenaItem | null {
  if (id < 0) return null;
  for (const it of s.items) if (it.id === id) return it;
  return null;
}

export function heldItem(s: ArenaState, f: ArenaFighter): ArenaItem | null {
  return itemById(s, f.held);
}

/** Every fighter has the same body: 14 pixels wide, 40 high, 26 when crouching. */
export const BODY_HALF = px(7);
export const BODY_H = px(40);
export const CROUCH_H = px(24);
export const LOW_HALF = px(14);
export const LOW_H = px(14);

export function heightOf(f: ArenaFighter): number {
  if (f.ragdoll > 0 || !f.alive) return LOW_H;
  return f.crouch ? CROUCH_H : BODY_H;
}

export function hurtBox(f: ArenaFighter): Box {
  const h = heightOf(f);
  const half = f.ragdoll > 0 || !f.alive ? LOW_HALF : BODY_HALF;
  return { l: f.x - half, r: f.x + half, t: f.y - h, b: f.y };
}

/** The middle of the body, for blasts. */
export function middleOf(f: ArenaFighter): { x: number; y: number } {
  return { x: f.x, y: f.y - (f.ragdoll > 0 || !f.alive ? px(7) : px(20)) };
}

/** A gun points up while its fighter floats in the air with jump held. */
export function aimsUp(s: ArenaState, f: ArenaFighter): boolean {
  if (f.grounded || f.ragdoll > 0 || !f.alive || (f.input & 4) === 0 || f.vy <= 0) return false;
  const it = heldItem(s, f);
  return !!it && WEAPONS[it.kind]?.aims === true;
}

// Where the front hand is, in pixels forward and up from the feet. The puppet
// drawing bends the arm to reach the same point.
const HAND_STAND = [px(12), px(23)];
const HAND_CROUCH = [px(12), px(14)];
const HAND_UP = [px(5), px(31)];
const HAND_CARRY = [px(9), px(30)];

export function handOffset(s: ArenaState, f: ArenaFighter): [number, number] {
  if (f.crouch) return [HAND_CROUCH[0], HAND_CROUCH[1]];
  if (aimsUp(s, f)) return [HAND_UP[0], HAND_UP[1]];
  if (heldItem(s, f)?.kind === 'c') return [HAND_CARRY[0], HAND_CARRY[1]];
  return [HAND_STAND[0], HAND_STAND[1]];
}

export function handPoint(s: ArenaState, f: ArenaFighter): { x: number; y: number } {
  const [hx, hy] = handOffset(s, f);
  return { x: f.x + f.facing * hx, y: f.y - hy };
}

/** Where shots come out of the thing in the hands. */
export function muzzle(s: ArenaState, f: ArenaFighter): { x: number; y: number } {
  const hand = handPoint(s, f);
  const it = heldItem(s, f);
  if (!it) return hand;
  const def = WEAPONS[it.kind];
  const dx = px(def.mx - def.hx);
  const dy = px(def.my - def.hy);
  if (aimsUp(s, f)) return { x: hand.x + f.facing * dy, y: hand.y - dx };
  return { x: hand.x + f.facing * dx, y: hand.y + dy };
}

/** True when nothing solid is on the straight line between two points. */
export function lineClear(tiles: readonly number[], x1: number, y1: number, x2: number, y2: number): boolean {
  const dist = Math.abs(x2 - x1) + Math.abs(y2 - y1);
  const n = Math.max(1, Math.ceil(dist / px(6)));
  for (let i = 1; i < n; i++) {
    const x = x1 + Math.trunc(((x2 - x1) * i) / n);
    const y = y1 + Math.trunc(((y2 - y1) * i) / n);
    if (tileAt(tiles, x, y) === Tile.Solid) return false;
  }
  return true;
}

/** True when there is something to stand on below this point, within `depth` units. */
export function floorBelow(tiles: readonly number[], x: number, y: number, depth = HU): boolean {
  const end = Math.min(HU + px(20), y + depth);
  for (let yy = y + px(2); yy < end; yy += px(8)) {
    const t = tileAt(tiles, x, yy);
    if (t !== Tile.Empty) return true;
  }
  return false;
}

/** Units to pixels, for events and drawing. */
export function toPixels(units: number): number {
  return units / FP;
}
