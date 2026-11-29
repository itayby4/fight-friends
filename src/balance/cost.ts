// The price of a move. Stronger, bigger and faster moves cost more, so a
// character cannot have attacks that are both powerful and quick.
//
// Costs are whole numbers in tenths of a point (125 means 12.5 points).
//
// The numbers here were tuned with "npm run move-probe". It builds
// characters whose moves trade one thing for another at the same cost
// (faster but weaker, bigger but weaker, and so on) and checks that they all
// win about as often. Change a number here, then run it again.
//
// KNOWN PROBLEM: these numbers were tuned before two rule changes (an air
// attack now keeps going after landing, and grabs exist). Under the new
// rules the move probe is off again: fast moves and launch power are too
// cheap, and slow moves too dear (results from 29% to 82%). The formula
// needs another tuning pass, done together with re-fitting the characters.
// Until then, the league ("npm run league") is the real test of a character.

import type { MoveSpec, SpecialSpec } from '../sim/character';
import { idiv } from '../sim/fixed';

/** Most points the five main moves together may cost, in tenths. */
export const MOVE_BUDGET = 750;
/**
 * Most points the four extra attacks together may cost, in tenths. It is a
 * separate pot, so leaving out the extras (and borrowing the main attacks
 * for free) never frees up points for the main moves.
 */
export const EXTRA_BUDGET = 450;
/** Most points a single move may cost, in tenths. */
export const MOVE_CAP = 260;

/** How hard a move hits: damage, starting knockback and knockback growth. */
function power(m: MoveSpec): number {
  return idiv(m.damage * 26 + m.knockback * 4 + m.growth * 5, 2);
}

/**
 * How slow a move is. A slow start counts twice as much as a slow finish.
 * Very slow moves are hard to land at all, so slowness past 40 counts double.
 */
function slowness(m: MoveSpec, chainable: boolean): number {
  // A normal attack that hits can be cancelled into the next attack, so a
  // long ending only slows it down when it misses. Only the first 20 ticks
  // of it earn a discount.
  const recovery = chainable ? Math.min(m.recovery, CHAIN_RECOVERY_CREDIT) : m.recovery;
  const s = m.startup * 2 + recovery + 6;
  return s > 40 ? s * 2 - 40 : s;
}

/** The most recovery ticks a chainable attack is credited for. */
const CHAIN_RECOVERY_CREDIT = 20;

/**
 * How much space a hitbox covers: mostly a flat amount, plus a little for
 * size and reach. Ordinary sizes matter less than power, but a box bigger
 * than 30 by 30 pixels gets expensive fast, so nobody can fill the screen.
 */
function coverage(width: number, height: number, reach: number): number {
  const area = width * height;
  const huge = Math.max(0, area - 900);
  return 100 + idiv(area, 60) + idiv(huge, 20) + idiv(Math.max(0, reach), 4);
}

/**
 * Cost of a normal attack.
 *
 *   cost = power x coverage x time active / slowness
 */
export function moveCost(m: MoveSpec, chainable = true): number {
  const reach = m.hitbox.x + idiv(m.hitbox.w, 2);
  // Reach past 30 pixels lets a fighter hit from where they cannot be hit
  // back, so every pixel past that costs extra.
  const cover = coverage(m.hitbox.w, m.hitbox.h, reach) + Math.max(0, reach - 30) * 2;
  const timeActive = 100 + m.active * 3;
  return idiv(power(m) * cover * timeActive, slowness(m, chainable) * 1000);
}

/** Cost of a special. Each template adds a price for what makes it special. */
export function specialCost(s: SpecialSpec): number {
  if (s.template === 'dash') {
    // A dash is an attack plus free movement. Pay for the distance covered.
    const distance = idiv(s.speed * s.active, 10);
    return moveCost(s, false) + distance;
  }
  if (s.template === 'leap') {
    // A leap is an attack plus a free trip upward, which saves a fighter who
    // was knocked off the stage. Height is worth more than distance.
    const height = idiv(s.speed * s.active, 10);
    return moveCost(s, false) + height * 2;
  }
  // A projectile hits from far away, which is safe, so it costs triple.
  const range = idiv(s.speed * s.life, 15);
  const cover = coverage(s.size, s.size, range);
  return idiv(power(s) * cover * 300, slowness(s, false) * 1000);
}

/** Show a cost as points, for example 125 becomes "12.5". */
export function formatCost(cost: number): string {
  return `${idiv(cost, 10)}.${cost % 10}`;
}
