// The computer fighters of the arena. They live inside the simulation and use
// the match's own random numbers, so they play the same way on every computer
// and an online match can have them too.
//
// A bot runs for the nearest weapon, steps away from an armed fighter, then
// hunts the nearest fighter and fires when it has a clear straight line. It
// never walks into a pit: it jumps the gap when there is ground on the other
// side. The three strengths differ in how long they aim, how much their
// shots wander (see wobbleOf in sim.ts) and how often they step away.

import { firstMove, Move, navOf, type Nav } from './nav';
import { ABtn, COLS, HU, px, ROWS, Tile, TOPU, TU, WU, type ArenaConfig, type ArenaFighter, type ArenaItem, type ArenaState } from './types';
import { WEAPONS } from './weapons';
import { chance, clamp, floorBelow, heldItem, lineClear, muzzle, randInt, solidAt, tileAt } from './world';

/** Ticks a bot lines up a shot before it fires, by strength. */
const AIM_WAIT = [0, 34, 20, 9];
/** Percent of ticks a bot steps away from an armed fighter, by strength. */
const FLEE = [0, 45, 80, 92];
/** Percent of ticks a bot throws junk at a near fighter, by strength. */
const THROW = [0, 3, 6, 9];

const GUNS = 'nasvk';

function armed(it: ArenaItem | null): boolean {
  if (!it) return false;
  if (GUNS.includes(it.kind)) return it.ammo > 0;
  if (it.kind === 'l') return it.ammo > 0;
  return it.kind === 'b' || it.kind === 'r' || it.kind === 'd';
}

function dist2(a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

/** The standing place under a fighter's feet, or -1. */
function standCell(nav: Nav, x: number, y: number): number {
  const col = Math.floor(x / TU);
  const row = Math.floor((y - TOPU) / TU) - 1;
  if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return -1;
  const i = row * COLS + col;
  return nav.stand[i] ? i : -1;
}

/** The standing place at or just below a goal, or -1. */
function goalCell(nav: Nav, x: number, y: number): number {
  const col = Math.floor(x / TU);
  const row = Math.floor((y - TOPU) / TU) - 1;
  for (let r = Math.max(0, row); r < Math.min(ROWS, row + 6); r++) {
    for (const c of [col, col - 1, col + 1]) {
      if (c >= 0 && c < COLS && nav.stand[r * COLS + c]) return r * COLS + c;
    }
  }
  return -1;
}

/** Follow the next move of the way on the jump map. */
function followRoute(s: ArenaState, f: ArenaFighter, input: number): number {
  const bot = f.bot!;
  const toCol = bot.navTo % COLS;
  const toRow = Math.floor(bot.navTo / COLS);
  const tx = toCol * TU + TU / 2;
  const dx = tx - f.x;
  const feetRow = Math.floor((f.y - TOPU) / TU) - 1;
  input &= ~(ABtn.Left | ABtn.Right);
  if (Math.abs(dx) > px(3)) input |= dx > 0 ? ABtn.Right : ABtn.Left;
  if (bot.navKind === Move.Drop) {
    if (f.grounded) input |= ABtn.Down | (s.tick % 2 ? ABtn.Up : 0);
    input &= ~(ABtn.Left | ABtn.Right);
  } else if (bot.navKind === Move.Jump) {
    // Jump from about the middle of the tile, then steer to the landing place.
    if (f.grounded && Math.abs(f.x - (bot.navFrom % COLS) * TU - TU / 2) < px(6)) input |= ABtn.Up;
    if (!f.grounded && (toRow < feetRow || f.vy > 0)) input |= ABtn.Up;
    // Under a solid ledge: rise first, then move over it.
    if (!f.grounded && f.vy < 0 && toRow < feetRow && solidAt(s.tiles, f.x + Math.sign(dx) * px(12), f.y - px(8))) {
      input &= ~(ABtn.Left | ABtn.Right);
    }
  } else if (!f.grounded && f.vy > 0 && toRow < feetRow) {
    input |= ABtn.Up;
  }
  return input;
}

/** Go straight at a goal: jump at walls and to reach higher floors, drop down to lower ones. */
function walkStraight(s: ArenaState, f: ArenaFighter, goal: { x: number; y: number }, input: number): number {
  const tiles = s.tiles;
  const dx = goal.x - f.x;
  const dy = goal.y - f.y;
  if (Math.abs(dx) > px(6)) input |= dx > 0 ? ABtn.Right : ABtn.Left;
  const side = Math.sign(dx) || f.facing;
  const ahead = f.x + side * px(12);
  const wall = solidAt(tiles, ahead, f.y - px(8)) || solidAt(tiles, ahead, f.y - px(30));
  // Never walk into a pit. Jump it when there is ground on the other side, else stop.
  if (f.grounded && !floorBelow(tiles, ahead, f.y)) {
    let across = false;
    for (let d = 2; d <= 6; d++) if (floorBelow(tiles, f.x + side * d * TU, f.y, px(40))) across = true;
    if (across) input |= ABtn.Up;
    else input &= ~(ABtn.Left | ABtn.Right);
  }
  if (f.grounded && (wall || (dy < -px(24) && Math.abs(dx) < px(70) && chance(s, 25)) || (dy < -px(24) && chance(s, 2)))) {
    input |= ABtn.Up;
  }
  if (!f.grounded && f.vy > 0 && (dy < -px(10) || wall)) input |= ABtn.Up;
  if (
    dy > px(30) &&
    f.grounded &&
    tileAt(tiles, f.x, f.y + px(1)) === Tile.OneWay &&
    Math.abs(dx) < px(90) &&
    floorBelow(tiles, f.x, f.y + TU) &&
    f.y + TU < HU
  ) {
    input |= ABtn.Down | (s.tick % 2 ? ABtn.Up : 0);
  }
  return input;
}

export function botInput(s: ArenaState, _cfg: ArenaConfig, i: number, level: number): number {
  const f = s.fighters[i];
  const bot = f.bot;
  if (!bot || !f.alive) return 0;
  if (s.phase !== 'fight' && s.phase !== 'end') return 0;
  let input = 0;
  if (s.phase === 'end') {
    if (s.winner === i && s.phaseT % 40 === 10) input |= ABtn.Shout;
    return input;
  }
  if (f.ragdoll > 0) return f.ragdoll > 22 && (s.tick + i) % 3 === 0 ? ABtn.Up : 0;
  const strength = clamp(level, 1, 3);
  const tiles = s.tiles;
  const enemies: ArenaFighter[] = s.fighters.filter((o, j) => j !== i && o.alive);
  let nearest: ArenaFighter | null = null;
  for (const o of enemies) if (!nearest || dist2(o, f) < dist2(nearest, f)) nearest = o;
  let goal: { x: number; y: number } | null = null;
  const it = heldItem(s, f);

  if (!armed(it)) {
    // Empty hands, or a thing that does not fight: throw it at someone close, or go and get a weapon.
    if (it && nearest && Math.abs(nearest.y - f.y) < px(30) && Math.abs(nearest.x - f.x) < px(120) && chance(s, THROW[strength])) {
      return ABtn.Grab | (nearest.x > f.x ? ABtn.Right : ABtn.Left);
    }
    let best: ArenaItem | null = null;
    let bestD = Infinity;
    for (const other of s.items) {
      if (other.holder >= 0 || other.dead || other.kind === 'c' || WEAPONS[other.kind]?.fixed) continue;
      if (other.kind === 'b' && other.fuse > 0) continue;
      if ((other.kind === 'h' && f.helmet) || (other.kind === 'j' && f.boots)) continue;
      if (GUNS.includes(other.kind) && other.ammo <= 0) continue;
      const d = Math.abs(other.x - f.x) + Math.trunc((Math.abs(other.y - f.y) * 16) / 10);
      if (d < bestD) {
        bestD = d;
        best = other;
      }
    }
    const threat = enemies.find((o) => {
      const held = heldItem(s, o);
      if (!armed(held)) return false;
      const range = held!.kind === 'r' ? px(110) : px(70);
      return Math.abs(o.y - f.y) < px(30) && Math.abs(o.x - f.x) < range;
    });
    if (threat && chance(s, FLEE[strength])) {
      const away = f.x < threat.x ? -1 : 1;
      goal = { x: clamp(f.x + away * px(80), px(20), WU - px(20)), y: f.y };
      if (f.grounded && chance(s, 8)) input |= ABtn.Up;
    } else if (best) {
      goal = best;
      if (it && Math.abs(best.x - f.x) < px(40)) {
        // Drop the junk in the hands first.
        input |= (s.tick + i) % 6 === 0 ? ABtn.Grab | ABtn.Down : 0;
      } else if (Math.abs(best.x - f.x) < px(12) && best.y > f.y - px(40) && best.y < f.y + px(6)) {
        input |= (s.tick + i) % 4 === 0 ? ABtn.Grab : 0;
      }
    } else if (nearest) goal = nearest;
  } else if (nearest && it) {
    goal = nearest;
    const dy = nearest.y - f.y;
    const dx = nearest.x - f.x;
    if (GUNS.includes(it.kind)) {
      const m = muzzle(s, f);
      const lined = Math.abs(dy) < px(16);
      const range = it.kind === 's' ? px(190) : it.kind === 'k' ? px(400) : px(560);
      const tooClose = it.kind === 'k' && Math.abs(dx) < px(60);
      if (lined && Math.abs(dx) < range && !tooClose && lineClear(tiles, m.x, m.y, nearest.x, nearest.y - px(20))) {
        if (Math.sign(dx) !== f.facing) input |= dx > 0 ? ABtn.Right : ABtn.Left;
        else {
          bot.aim++;
          if (bot.aim > AIM_WAIT[strength] + ((i * 7) % 13)) {
            input |= ABtn.Use;
            // The nail strip fires while use is held; the others need a fresh press.
            if (it.kind !== 'a') bot.aim = 0;
          }
          goal = null;
        }
      } else if (dy < -px(40) && Math.abs(dx) < px(26) && it.kind !== 'k') {
        // The target is right above: jump, float and fire up.
        input |= ABtn.Up;
        if (!f.grounded && f.vy > 0 && f.fireCd === 0 && (it.kind === 'a' || s.tick % 2 === 1)) input |= ABtn.Use;
        goal = null;
      } else bot.aim = 0;
    } else if (it.kind === 'r' || it.kind === 'd') {
      if (Math.abs(dx) < px(34) && Math.abs(dy) < px(26)) {
        if (Math.sign(dx) !== f.facing) input |= dx > 0 ? ABtn.Right : ABtn.Left;
        else input |= ABtn.Use;
      }
    } else if (it.kind === 'l') {
      if (Math.abs(dx) < px(70) && Math.abs(dy) < px(24)) {
        if (Math.sign(dx) !== f.facing) input |= dx > 0 ? ABtn.Right : ABtn.Left;
        else input |= ABtn.Use;
      }
    } else if (it.kind === 'b') {
      // Light it near a fighter, carry it closer, and throw it late, so it
      // goes off soon after it lands.
      if (it.fuse === 0 && Math.abs(dx) < px(200)) input |= ABtn.Use;
      const late = it.fuse > 0 && it.fuse < 60;
      const close = Math.abs(dx) < px(130) && Math.abs(dy) < px(60);
      if (it.fuse > 0 && (it.fuse < 34 || (late && close))) {
        input |= (dx > 0 ? ABtn.Right : ABtn.Left) | ABtn.Grab | (dy < -px(20) ? ABtn.Up : 0);
      }
    }
  }

  // Walk to the goal. The jump map gives the next move: walk, fall off an
  // edge, drop through a thin platform, or jump. Without a way on the map,
  // walk straight at it, jump at walls, and never walk into a pit.
  if (bot.wander > 0) {
    bot.wander--;
    input |= bot.wanderDir > 0 ? ABtn.Right : ABtn.Left;
    if (f.grounded && chance(s, 6)) input |= ABtn.Up;
  } else if (goal) {
    const nav = navOf(tiles);
    const here = f.grounded ? standCell(nav, f.x, f.y) : -1;
    const there = goalCell(nav, goal.x, goal.y);
    if (here >= 0 && there >= 0 && (bot.navFrom !== here || bot.navGoal !== there)) {
      const move = firstMove(nav, here, there);
      bot.navFrom = here;
      bot.navGoal = there;
      bot.navTo = move ? move.to : -1;
      bot.navKind = move ? move.kind : -1;
    }
    const routed = bot.navTo >= 0 && here !== there && there >= 0;
    if (routed) input = followRoute(s, f, input);
    else input = walkStraight(s, f, goal, input);
  }
  const jumping = bot.navKind === Move.Jump && bot.navTo >= 0;
  if (!f.grounded && !jumping && !floorBelow(tiles, f.x + f.vx * 8, f.y)) {
    // In the air over a pit: steer to the nearest floor and float.
    let way = 0;
    for (let d = 1; d <= 12 && !way; d++) {
      const first = (Math.sign(f.vx) || 1) * d * px(8);
      if (floorBelow(tiles, f.x + first, f.y)) way = Math.sign(first);
      else if (floorBelow(tiles, f.x - first, f.y)) way = -Math.sign(first);
    }
    if (!way) way = f.x > WU / 2 ? -1 : 1;
    input = (input & ~(ABtn.Left | ABtn.Right)) | (way < 0 ? ABtn.Left : ABtn.Right) | ABtn.Up;
  }
  if (Math.abs(f.x - bot.lastX) < px(0.3) && goal && !(input & ABtn.Use)) bot.stuck++;
  else bot.stuck = 0;
  bot.lastX = f.x;
  if (bot.stuck > 50) {
    bot.wander = 30 + randInt(s, 40);
    bot.wanderDir = randInt(s, 2) === 0 ? -1 : 1;
    bot.stuck = 0;
  }
  // A jump is held down for a while, so it is a full jump and not a short hop.
  if (input & ABtn.Up && f.grounded && !(input & ABtn.Down) && !(f.prev & ABtn.Up)) bot.hold = 18;
  if (bot.hold > 0) {
    bot.hold--;
    input |= ABtn.Up;
  } else if (f.grounded && f.prev & ABtn.Up && !(input & ABtn.Down)) input &= ~ABtn.Up;
  if (bot.shoutAt > 0 && --bot.shoutAt === 0) input |= ABtn.Shout;
  return input;
}
