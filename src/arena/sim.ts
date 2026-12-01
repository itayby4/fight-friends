// The arena rules, tick by tick. See types.ts for what the arena is.
//
// Everything here uses whole numbers in units (256 units = 1 pixel), and
// every random number comes from the match's own seed. So the same config and
// the same buttons always give the same match, on every computer.

import { idiv } from '../sim/fixed';
import { botInput } from './bot';
import { parseLevel } from './levels';
import {
  ABtn,
  COLS,
  HU,
  px,
  ROWS,
  Tile,
  TOPU,
  TU,
  WU,
  type ArenaConfig,
  type ArenaEvent,
  type ArenaFighter,
  type ArenaItem,
  type ArenaShot,
  type ArenaState,
} from './types';
import { ANY_WEAPON, WEAPONS } from './weapons';
import {
  aimsUp,
  clamp,
  handPoint,
  heightOf,
  heldItem,
  hurtBox,
  inBox,
  itemById,
  middleOf,
  muzzle,
  overlap,
  randInt,
  randRange,
  sign,
  tileAt,
  toPixels,
  type Box,
} from './world';

// Movement, in units per tick.
export const RUN = px(2.5);
export const GRAV = px(0.34);
export const JUMP = px(7.2);
export const MAX_FALL = px(7.5);
/** Holding jump while falling floats down at this speed. */
export const FLOAT = px(1.15);
/** Letting go of jump early cuts the jump to a hop. */
const HOP_CAP = px(2.2);
const ACCEL_GROUND = px(0.5);
const ACCEL_AIR = px(0.28);
/** Crawling speed, while crouching. */
const CRAWL = px(0.9);

// Round flow, in ticks.
/** One fighter left: wait this long before they win, in case they go down too. */
export const END_DELAY = 50;
export const ZOOM_T = 80;
export const WIPE_T = 46;
export const SCORE_T = 300;
/** On the winners' stand with no person playing, start a new match after this long. */
export const MATCH_T = 600;
/** A round with more than one fighter left ends with no winner after 45 seconds. */
export const ROUND_LIMIT = 45 * 60;
export const DEFAULT_TARGET = 10;
export const DEFAULT_SCORE_EVERY = 5;

const BOMB_FUSE = 150;
const THROWN_T = 45;
const RAGDOLL_MIN = 16;
const RAGDOLL_MAX = 110;

/** Where this tick's events go. Set only while a tick runs. */
let out: ArenaEvent[] | null = null;

function emit(e: ArenaEvent): void {
  out?.push(e);
}

function at(type: ArenaEvent['type'], x: number, y: number, p = -1, extra: Partial<ArenaEvent> = {}): void {
  if (out) emit({ type, x: toPixels(x), y: toPixels(y), p, ...extra });
}

export function targetOf(cfg: ArenaConfig): number {
  return cfg.target && cfg.target > 0 ? cfg.target : DEFAULT_TARGET;
}

export function scoreEveryOf(cfg: ArenaConfig): number {
  return cfg.scoreEvery && cfg.scoreEvery > 0 ? cfg.scoreEvery : DEFAULT_SCORE_EVERY;
}

function newFighter(bot: boolean): ArenaFighter {
  return {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    facing: 1,
    grounded: false,
    coyote: 0,
    crouch: false,
    slide: false,
    dropT: 0,
    ragdoll: 0,
    spin: 0,
    alive: true,
    deadT: 0,
    held: -1,
    helmet: false,
    boots: false,
    airJump: 0,
    fireCd: 0,
    swing: 0,
    streak: 0,
    shoutT: 0,
    input: 0,
    prev: 0,
    score: 0,
    kills: 0,
    shouts: 0,
    falls: 0,
    bot: bot
      ? { stuck: 0, lastX: 0, wander: 0, wanderDir: 1, aim: 0, shoutAt: 0, hold: 0, navFrom: -1, navGoal: -1, navTo: -1, navKind: -1 }
      : null,
  };
}

/** A fresh random order of the levels, not starting with the one just played. */
function makeOrder(s: ArenaState, count: number, last: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = randInt(s, i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (order.length > 1 && order[0] === last) [order[0], order[1]] = [order[1], order[0]];
  return order;
}

export function createArena(cfg: ArenaConfig): ArenaState {
  if (cfg.levels.length === 0) throw new Error('an arena match needs at least one level');
  const players = clamp(Math.trunc(cfg.players), 1, 4);
  const s: ArenaState = {
    tick: 0,
    round: 1,
    roundTick: 0,
    phase: 'fight',
    phaseT: 0,
    winner: -1,
    lastWinner: -1,
    level: 0,
    order: [],
    orderAt: 0,
    tiles: [],
    flagX: -1,
    flagY: -1,
    fighters: Array.from({ length: players }, (_, i) => newFighter((cfg.bots[i] ?? 0) > 0)),
    items: [],
    shots: [],
    nextId: 1,
    rng: (cfg.seed >>> 0) % 2147483647 || 1,
    matches: 0,
    challenge: cfg.challenge ? { done: false, failed: false, count: 0, total: 0, time: 0, throws: 0 } : null,
  };
  s.order = makeOrder(s, cfg.levels.length, -1);
  s.level = s.order[0];
  startRound(s, cfg);
  return s;
}

export function cloneArena(s: ArenaState): ArenaState {
  return structuredClone(s);
}

/** A fingerprint of the whole match, to check that two computers agree. */
export function hashArena(s: ArenaState): number {
  const text = JSON.stringify(s);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function addItem(s: ArenaState, kind: string, x: number, y: number, onPad: boolean): ArenaItem {
  const it: ArenaItem = {
    id: s.nextId++,
    kind,
    x,
    y,
    vx: 0,
    vy: 0,
    grounded: true,
    ammo: WEAPONS[kind]?.ammo ?? 0,
    fuse: 0,
    holder: -1,
    thrower: -1,
    thrownT: 0,
    onPad,
    hp: kind === 'c' ? 2 : 1,
    spin: 0,
    facing: x < WU / 2 ? 1 : -1,
    timer: 0,
    dead: false,
  };
  if (kind === 'x') it.timer = 50 + ((it.id * 23) % 50);
  s.items.push(it);
  return it;
}

function startRound(s: ArenaState, cfg: ArenaConfig): void {
  const level = parseLevel(cfg.levels[s.level]);
  s.tiles = level.tiles.slice();
  s.items = [];
  s.shots = [];
  s.roundTick = 0;
  s.winner = -1;
  s.phase = 'fight';
  s.phaseT = 0;
  s.flagX = level.flag ? level.flag.x : -1;
  s.flagY = level.flag ? level.flag.y : -1;
  for (const pad of level.pads) {
    const kind = pad.kind === '?' ? ANY_WEAPON[randInt(s, ANY_WEAPON.length)] : pad.kind;
    // Crates start loose; everything else waits on its pad.
    addItem(s, kind, pad.x, pad.y, kind !== 'c');
  }
  // Start points are shuffled each round, so nobody owns the best one.
  const spots = level.spawns.length > 0 ? level.spawns.slice() : [{ x: WU / 2, y: TOPU + 19 * TU }];
  for (let i = spots.length - 1; i > 0; i--) {
    const j = randInt(s, i + 1);
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }
  if (s.challenge && level.spawns.length > 0) {
    // A challenge always starts at the first start point of the level.
    spots.splice(0, spots.length, ...level.spawns);
  }
  s.fighters.forEach((f, i) => {
    const spot = spots[i % spots.length];
    // More fighters than start points: stand next to each other.
    const shift = Math.trunc(i / spots.length) * px(18);
    Object.assign(f, {
      x: spot.x + shift,
      y: spot.y,
      vx: 0,
      vy: 0,
      facing: spot.x < WU / 2 ? 1 : -1,
      grounded: true,
      coyote: 0,
      crouch: false,
      slide: false,
      dropT: 0,
      ragdoll: 0,
      spin: 0,
      alive: true,
      deadT: 0,
      held: -1,
      helmet: false,
      boots: false,
      airJump: 0,
      fireCd: 0,
      swing: 0,
      streak: 0,
      shoutT: 0,
      input: 0,
      prev: 0,
    });
    if (f.bot) Object.assign(f.bot, { stuck: 0, wander: 0, aim: 0, hold: 0, lastX: f.x, navFrom: -1, navGoal: -1, navTo: -1, navKind: -1 });
  });
  if (s.challenge) {
    s.challenge.count = 0;
    s.challenge.total = goalTotal(s, cfg);
  }
}

function goalKind(cfg: ArenaConfig): string {
  switch (cfg.challenge?.goal) {
    case 'targets':
      return 'o';
    case 'turrets':
      return 'x';
    case 'crates':
      return 'c';
    default:
      return '';
  }
}

function goalTotal(s: ArenaState, cfg: ArenaConfig): number {
  if (cfg.challenge?.goal === 'reach') return 1;
  const kind = goalKind(cfg);
  return s.items.filter((it) => it.kind === kind).length;
}

// ------------------------------------------------------------------ moving bodies

interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  grounded: boolean;
}

const SIDE_PROBE = px(6);
const EDGE = px(2);

/**
 * Move a box with its feet at (x, y), `half` wide on each side and `h` high,
 * through the tiles. `bounce` is in percent.
 */
function moveBody(tiles: readonly number[], body: Body, half: number, h: number, oneWay: boolean, bounce: number): void {
  // Sideways.
  let nx = body.x + body.vx;
  if (body.vx !== 0) {
    const side = body.vx > 0 ? nx + half : nx - half;
    let hit = false;
    for (let y = body.y - h + EDGE; y <= body.y - EDGE && !hit; y += SIDE_PROBE) hit = solidHere(tiles, side, y);
    if (!hit) hit = solidHere(tiles, side, body.y - EDGE);
    if (hit) {
      const col = Math.floor(side / TU);
      nx = body.vx > 0 ? col * TU - half - 1 : (col + 1) * TU + half + 1;
      body.vx = -idiv(body.vx * bounce, 100);
    }
  }
  body.x = nx;
  // Up and down.
  const ny = body.y + body.vy;
  body.grounded = false;
  if (body.vy >= 0) {
    for (const x of [body.x - half + px(1), body.x, body.x + half - px(1)]) {
      const t = tileAt(tiles, x, ny);
      const rowTop = TOPU + Math.floor((ny - TOPU) / TU) * TU;
      const crossed = body.y <= rowTop + px(0.5);
      if (t === Tile.Solid || t === Tile.Glass || (t === Tile.OneWay && oneWay && crossed)) {
        body.y = rowTop;
        body.vy = bounce > 0 && body.vy > px(2) ? -idiv(body.vy * bounce, 100) : 0;
        body.grounded = body.vy === 0;
        return;
      }
    }
    body.y = ny;
  } else {
    const head = ny - h;
    for (const x of [body.x - half + px(1), body.x + half - px(1)]) {
      if (solidHere(tiles, x, head)) {
        const rowBottom = TOPU + (Math.floor((head - TOPU) / TU) + 1) * TU;
        body.y = rowBottom + h + 1;
        body.vy = 0;
        return;
      }
    }
    body.y = ny;
  }
}

/** True when a standing body would hit a roof above this fighter. */
function lowRoof(tiles: readonly number[], f: ArenaFighter): boolean {
  const y = f.y - px(30);
  return solidHere(tiles, f.x - px(6), y) || solidHere(tiles, f.x + px(6), y);
}

function solidHere(tiles: readonly number[], x: number, y: number): boolean {
  const t = tileAt(tiles, x, y);
  return t === Tile.Solid || t === Tile.Glass;
}

// ------------------------------------------------------------------ the fighters

function pressed(f: ArenaFighter, bit: number): boolean {
  return (f.input & bit) !== 0 && (f.prev & bit) === 0;
}

function kill(s: ArenaState, i: number, by: number, pushX: number, pushY: number, cause: string): void {
  const f = s.fighters[i];
  if (!f.alive) return;
  f.alive = false;
  f.deadT = 0;
  f.ragdoll = 0;
  f.vx = pushX;
  f.vy = pushY;
  f.spin = 0;
  f.crouch = false;
  f.slide = false;
  dropHeld(s, f, idiv(pushX * 30, 100), -px(3));
  if (by >= 0 && by !== i) s.fighters[by].kills++;
  at('down', f.x, f.y - px(22), i, { by, vx: toPixels(pushX), kind: cause });
}

function dropHeld(s: ArenaState, f: ArenaFighter, vx: number, vy: number): void {
  const it = heldItem(s, f);
  f.held = -1;
  if (!it) return;
  it.holder = -1;
  it.x = f.x;
  it.y = f.y - px(18);
  it.vx = vx;
  it.vy = vy;
  it.grounded = false;
  it.onPad = false;
  it.thrower = -1;
}

function toRagdoll(s: ArenaState, f: ArenaFighter, vx: number, vy: number): void {
  if (!f.alive) return;
  dropHeld(s, f, idiv(vx, 2), -px(2));
  f.ragdoll = 1;
  f.vx = vx;
  f.vy = vy;
  f.crouch = false;
  f.slide = false;
  f.swing = 0;
}

function updateFighter(s: ArenaState, i: number): void {
  const f = s.fighters[i];
  const tiles = s.tiles;
  if (!f.alive) {
    f.deadT++;
    if (f.y > HU + px(80)) return;
    f.vy = Math.min(MAX_FALL, f.vy + GRAV);
    f.vx = f.grounded ? idiv(f.vx * 80, 100) : idiv(f.vx * 99, 100);
    moveBody(tiles, f, px(12), px(12), true, 30);
    if (!f.grounded) f.spin += idiv(f.vx * 50, 256);
    else f.spin += idiv((f.spin >= 0 ? 1571 : -1571) - f.spin, 4);
    return;
  }
  if (f.fireCd > 0) f.fireCd--;
  if (f.swing > 0) f.swing--;
  if (f.shoutT > 0) f.shoutT--;
  if (f.dropT > 0) f.dropT--;
  const dir = (f.input & ABtn.Right ? 1 : 0) - (f.input & ABtn.Left ? 1 : 0);

  if (f.ragdoll > 0) {
    f.ragdoll++;
    f.vy = Math.min(MAX_FALL, f.vy + GRAV);
    if (f.grounded) f.vx = idiv(f.vx * 86, 100);
    moveBody(tiles, f, px(10), px(14), true, 35);
    f.spin += idiv(f.vx * 90, 256) + (f.grounded ? 0 : 20 * (sign(f.vx) || 1));
    const wantsUp = pressed(f, ABtn.Up) || pressed(f, ABtn.Rag);
    if ((f.ragdoll > RAGDOLL_MIN && wantsUp) || f.ragdoll > RAGDOLL_MAX) {
      f.ragdoll = 0;
      f.spin = 0;
      if (f.grounded) f.vy = -px(3.2);
    }
  } else if (pressed(f, ABtn.Rag)) {
    // Fall over on purpose: a low, tumbling body that shots at head height miss.
    toRagdoll(s, f, idiv(f.vx * 12, 10), f.vy - px(1));
  } else {
    const wantsDown = (f.input & ABtn.Down) !== 0;
    const onOneWay = f.grounded && tileAt(tiles, f.x, f.y + px(1)) === Tile.OneWay;
    if (f.grounded) f.airJump = f.boots ? 1 : 0;
    if (wantsDown && pressed(f, ABtn.Up) && onOneWay) {
      // Down and jump: drop through the thin platform.
      f.dropT = 12;
      f.y += px(2);
      f.grounded = false;
    } else if (pressed(f, ABtn.Up) && (f.grounded || f.coyote > 0) && !f.crouch) {
      f.vy = -JUMP;
      f.grounded = false;
      f.coyote = 0;
      at('jump', f.x, f.y, i);
    } else if (pressed(f, ABtn.Up) && !f.grounded && f.airJump > 0) {
      // Spring boots: one more jump in the air.
      f.airJump--;
      f.vy = -idiv(JUMP * 85, 100);
      at('jump', f.x, f.y, i, { kind: 'j' });
    }
    // Under a low roof a fighter cannot stand up: it stays down and crawls.
    f.crouch = f.grounded && (wantsDown || lowRoof(tiles, f));
    f.slide = f.crouch && Math.abs(f.vx) > px(1.4);
    if (dir) f.facing = dir;
    const accel = f.grounded ? ACCEL_GROUND : ACCEL_AIR;
    if (f.slide) f.vx = idiv(f.vx * 965, 1000);
    else if (f.crouch) f.vx = dir ? f.vx + clamp(dir * CRAWL - f.vx, -ACCEL_AIR, ACCEL_AIR) : idiv(f.vx * 70, 100);
    else if (dir) f.vx += clamp(dir * RUN - f.vx, -accel, accel);
    else f.vx = f.grounded ? idiv(f.vx * 62, 100) : idiv(f.vx * 94, 100);
    // Gravity, a short hop when jump is let go, and a slow fall while it is held.
    f.vy = Math.min(MAX_FALL, f.vy + GRAV);
    if (!(f.input & ABtn.Up) && f.vy < -HOP_CAP) f.vy = -HOP_CAP;
    if (f.input & ABtn.Up && f.vy > FLOAT && !f.grounded) f.vy = FLOAT;
    const wasGrounded = f.grounded;
    moveBody(tiles, f, px(7), heightOf(f), f.dropT === 0, 0);
    if (wasGrounded && !f.grounded && f.vy >= 0) f.coyote = 6;
    else if (f.coyote > 0) f.coyote--;
    if (!wasGrounded && f.grounded) at('land', f.x, f.y, i);
    useAndGrab(s, i);
  }
  if (pressed(f, ABtn.Shout) && f.shoutT < 20) {
    f.shoutT = 40;
    f.shouts++;
    at('shout', f.x, f.y - px(54), i);
  }
  if (f.y > HU + px(30)) {
    f.falls++;
    kill(s, i, -1, 0, 0, 'fall');
  }
}

/** How far a fighter can reach to pick something up. */
function pickTarget(s: ArenaState, f: ArenaFighter): ArenaItem | null {
  let best: ArenaItem | null = null;
  let bestD = px(26);
  for (const other of s.items) {
    if (other.holder >= 0 || other.dead || WEAPONS[other.kind]?.fixed) continue;
    const d = Math.abs(other.x - f.x) + Math.max(0, Math.abs(other.y - (f.y - px(8))) - px(18));
    if (d < bestD && other.y > f.y - px(52) && other.y < f.y + px(8)) {
      best = other;
      bestD = d;
    }
  }
  return best;
}

function useAndGrab(s: ArenaState, i: number): void {
  const f = s.fighters[i];
  const it = heldItem(s, f);
  if (pressed(f, ABtn.Grab)) {
    if (it) {
      // Throw: forward, up with jump held, or set it down while crouching.
      f.held = -1;
      it.holder = -1;
      it.onPad = false;
      const hand = handPoint(s, f);
      it.x = hand.x;
      it.y = hand.y + px(4);
      it.grounded = false;
      if (f.crouch) {
        it.vx = f.facing * px(1.2);
        it.vy = 0;
      } else {
        it.vx = f.facing * px(7.5) + idiv(f.vx * 40, 100);
        it.vy = f.input & ABtn.Up ? -px(7.5) : -px(2.4);
        it.thrower = i;
        it.thrownT = THROWN_T;
        if (s.challenge && i === 0) s.challenge.throws++;
      }
      at('throw', hand.x, hand.y, i);
    } else {
      const best = pickTarget(s, f);
      if (best) {
        best.onPad = false;
        if (best.kind === 'h' || best.kind === 'j') {
          if (best.kind === 'h') f.helmet = true;
          else f.boots = true;
          best.dead = true;
        } else {
          f.held = best.id;
          best.holder = i;
          best.thrower = -1;
          best.thrownT = 0;
        }
        at('pick', best.x, best.y, i, { kind: best.kind });
      }
    }
    return;
  }
  if (!it) {
    f.streak = 0;
    return;
  }
  const fire = pressed(f, ABtn.Use);
  const hold = (f.input & ABtn.Use) !== 0;
  if (!hold) f.streak = 0;
  switch (it.kind) {
    case 'n':
      if (fire && f.fireCd === 0) fireNail(s, i, it, 10, wobbleOf(s, i), px(0.7));
      break;
    case 'a':
      if (hold && f.fireCd === 0) {
        f.streak++;
        fireNail(s, i, it, 7, wobbleOf(s, i) + px(0.3) + Math.min(f.streak, 10) * px(0.18), px(0.35));
      }
      break;
    case 's':
      if (fire && f.fireCd === 0) fireScatter(s, i, it);
      break;
    case 'v':
      if (fire && f.fireCd === 0) fireRivet(s, i, it);
      break;
    case 'k':
      if (fire && f.fireCd === 0) fireRocket(s, i, it);
      break;
    case 'b':
      if (fire && it.fuse === 0) {
        it.fuse = BOMB_FUSE;
        at('fuse', it.x, it.y, i);
      }
      break;
    case 'r':
      if (fire && f.swing === 0) {
        f.swing = 18;
        at('swing', f.x, f.y - px(24), i);
      }
      break;
    case 'd':
      if (fire && f.swing === 0) {
        f.swing = 14;
        at('swing', f.x, f.y - px(24), i, { kind: 'd' });
      }
      break;
    case 'l':
      if (hold && it.ammo > 0) blow(s, i, it);
      else if (fire) at('click', f.x, f.y - px(24), i);
      break;
  }
}

/** How much a fighter's nails wander up and down: computer fighters aim worse. */
function wobbleOf(s: ArenaState, i: number): number {
  const f = s.fighters[i];
  if (!f.bot) return px(0.12);
  return [px(0.12), px(1.6), px(1.0), px(0.4)][botLevel(s, i)];
}

let currentCfg: ArenaConfig | null = null;

function botLevel(_s: ArenaState, i: number): number {
  return clamp(currentCfg?.bots[i] ?? 2, 1, 3);
}

function addShot(s: ArenaState, shot: ArenaShot): void {
  s.shots.push(shot);
}

function noAmmo(s: ArenaState, i: number): boolean {
  const f = s.fighters[i];
  const it = heldItem(s, f);
  if (it && it.ammo > 0) return false;
  f.fireCd = 10;
  at('click', f.x, f.y - px(24), i);
  return true;
}

function fireNail(s: ArenaState, i: number, it: ArenaItem, cooldown: number, wobble: number, kick: number): void {
  if (noAmmo(s, i)) return;
  const f = s.fighters[i];
  it.ammo--;
  f.fireCd = cooldown;
  const m = muzzle(s, f);
  const up = aimsUp(s, f);
  const wob = randRange(s, -wobble, wobble);
  addShot(s, {
    x: m.x,
    y: m.y,
    vx: up ? wob : f.facing * px(10),
    vy: up ? -px(10) : wob,
    life: 70,
    owner: i,
    kind: 'n',
    src: it.kind,
    age: 0,
  });
  if (up) f.vy += px(0.8);
  else f.vx -= f.facing * kick;
  at('shot', m.x, m.y, i, { kind: it.kind });
}

// Seven staples in a fan, as whole-number speeds (9 pixels a tick, angles
// from -0.22 to 0.22 radians).
const FAN: [number, number][] = [
  [2248, -503],
  [2279, -337],
  [2298, -169],
  [2304, 0],
  [2298, 169],
  [2279, 337],
  [2248, 503],
];

function fireScatter(s: ArenaState, i: number, it: ArenaItem): void {
  if (noAmmo(s, i)) return;
  const f = s.fighters[i];
  it.ammo--;
  f.fireCd = 34;
  const m = muzzle(s, f);
  const up = aimsUp(s, f);
  for (const [along, across] of FAN) {
    const speed = randRange(s, 92, 106);
    const jitter = randRange(s, -px(0.12), px(0.12));
    const a = idiv(along * speed, 100);
    const b = idiv(across * speed, 100) + jitter;
    addShot(s, {
      x: m.x,
      y: m.y,
      vx: up ? b : f.facing * a,
      vy: up ? -a : b,
      life: 25 + randInt(s, 6),
      owner: i,
      kind: 's',
      src: 's',
      age: 0,
    });
  }
  // The kick of the blast: fired in the air it throws the fighter back and
  // up. Fired up, it pushes the fighter down.
  if (up) f.vy += px(3);
  else {
    f.vx -= f.facing * px(3.6);
    if (!f.grounded) f.vy = Math.min(f.vy, -px(3.2));
  }
  at('blast', m.x, m.y, i);
}

function fireRivet(s: ArenaState, i: number, it: ArenaItem): void {
  if (noAmmo(s, i)) return;
  const f = s.fighters[i];
  it.ammo--;
  f.fireCd = 40;
  const m = muzzle(s, f);
  const up = aimsUp(s, f);
  addShot(s, { x: m.x, y: m.y, vx: up ? 0 : f.facing * px(16), vy: up ? -px(16) : 0, life: 50, owner: i, kind: 'v', src: 'v', age: 0 });
  if (up) f.vy += px(2);
  else {
    f.vx -= f.facing * px(4.5);
    if (!f.grounded) f.vy -= px(1);
  }
  at('rivet', m.x, m.y, i);
}

function fireRocket(s: ArenaState, i: number, it: ArenaItem): void {
  if (noAmmo(s, i)) return;
  const f = s.fighters[i];
  it.ammo--;
  f.fireCd = 30;
  const m = muzzle(s, f);
  const up = aimsUp(s, f);
  const wob = randRange(s, -px(0.25), px(0.25));
  addShot(s, {
    x: m.x,
    y: m.y,
    vx: up ? wob : f.facing * px(5),
    vy: up ? -px(5) : wob,
    life: 90,
    owner: i,
    kind: 'k',
    src: 'k',
    age: 0,
  });
  if (!up) f.vx -= f.facing * px(1);
  at('rocket', m.x, m.y, i);
}

/** The leaf blower: push fighters and junk away from the nozzle. */
function blow(s: ArenaState, i: number, it: ArenaItem): void {
  const f = s.fighters[i];
  it.ammo--;
  const m = muzzle(s, f);
  const up = aimsUp(s, f);
  const reach = px(70);
  const box: Box = up
    ? { l: m.x - px(22), r: m.x + px(22), t: m.y - reach, b: m.y + px(4) }
    : f.facing > 0
      ? { l: m.x - px(4), r: m.x + reach, t: m.y - px(26), b: m.y + px(22) }
      : { l: m.x - reach, r: m.x + px(4), t: m.y - px(26), b: m.y + px(22) };
  s.fighters.forEach((o, j) => {
    if (j === i || !o.alive) return;
    if (!overlap(box, hurtBox(o))) return;
    if (up) {
      o.vy = Math.max(-px(6), o.vy - px(0.9));
      o.grounded = false;
      return;
    }
    if (o.ragdoll === 0) toRagdoll(s, o, f.facing * px(3), -px(2));
    o.vx = clamp(o.vx + f.facing * px(0.6), -px(6), px(6));
  });
  for (const other of s.items) {
    if (other.dead || other.holder >= 0 || WEAPONS[other.kind]?.fixed) continue;
    if (!inBox(other.x, other.y - px(4), box)) continue;
    other.onPad = false;
    other.grounded = false;
    if (up) other.vy = Math.max(-px(6), other.vy - px(0.8));
    else {
      other.vx = clamp(other.vx + f.facing * px(0.5), -px(5), px(5));
      other.vy -= px(0.3);
    }
  }
  // The blower pushes back a little.
  if (up) f.vy = Math.min(MAX_FALL, f.vy + px(0.25));
  else f.vx -= f.facing * px(0.12);
  if (s.tick % 8 === 0) at('blow', m.x, m.y, i, { kind: up ? 'up' : f.facing > 0 ? 'right' : 'left' });
}

// ------------------------------------------------------------------ swings, glass, blasts

/** The rebar hits on ticks 4 to 12 of its swing; the lid bash on ticks 2 to 8. */
function swingBox(s: ArenaState, f: ArenaFighter): Box | null {
  if (!f.alive || f.ragdoll > 0 || f.swing === 0) return null;
  const it = heldItem(s, f);
  if (!it) return null;
  let reach = 0;
  if (it.kind === 'r' && f.swing >= 6 && f.swing <= 14) reach = px(30);
  else if (it.kind === 'd' && f.swing >= 6 && f.swing <= 12) reach = px(20);
  if (!reach) return null;
  const front = f.x + f.facing * px(6);
  return f.facing > 0
    ? { l: front, r: front + reach, t: f.y - px(46), b: f.y - px(6) }
    : { l: front - reach, r: front, t: f.y - px(46), b: f.y - px(6) };
}

/** The lid in the hands, as a wall in front of its fighter. */
function lidBox(s: ArenaState, f: ArenaFighter): Box | null {
  if (!f.alive || f.ragdoll > 0) return null;
  if (heldItem(s, f)?.kind !== 'd') return null;
  const a = f.x + f.facing * px(5);
  const b = f.x + f.facing * px(15);
  return { l: Math.min(a, b), r: Math.max(a, b), t: f.y - px(40), b: f.y - (f.crouch ? px(2) : px(8)) };
}

function breakGlass(s: ArenaState, x: number, y: number): void {
  const col = Math.floor(x / TU);
  const row = Math.floor((y - TOPU) / TU);
  if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return;
  const i = row * COLS + col;
  if (s.tiles[i] !== Tile.Glass) return;
  s.tiles[i] = Tile.Empty;
  at('glass', col * TU + TU / 2, TOPU + row * TU + TU / 2);
}

/** Break one thing on the level that can break: a crate, a can or a turret. */
function breakThing(s: ArenaState, cfg: ArenaConfig, it: ArenaItem): void {
  if (it.dead) return;
  if (it.holder >= 0) {
    const holder = s.fighters[it.holder];
    if (holder && holder.held === it.id) holder.held = -1;
  }
  it.dead = true;
  at(it.kind === 'c' ? 'crate' : 'target', it.x, it.y - px(6), -1, { kind: it.kind });
  if (s.challenge && it.kind === goalKind(cfg)) s.challenge.count++;
}

function breakable(kind: string): boolean {
  return kind === 'c' || kind === 'o' || kind === 'x';
}

function explode(s: ArenaState, cfg: ArenaConfig, x: number, y: number, radius: number, by: number, cause: string): void {
  const r2 = radius * radius;
  const wide = idiv(radius * 17, 10);
  const wide2 = wide * wide;
  s.fighters.forEach((f, i) => {
    if (!f.alive) return;
    const m = middleOf(f);
    const dx = m.x - x;
    const dy = m.y - y;
    const d2 = dx * dx + dy * dy;
    const away = sign(dx) || 1;
    if (d2 < r2) kill(s, i, by, away * px(5), -px(5), cause);
    else if (d2 < wide2) toRagdoll(s, f, away * px(4), -px(4));
  });
  const tiles = Math.ceil(radius / TU);
  for (let r = -tiles; r <= tiles; r++) for (let c = -tiles; c <= tiles; c++) breakGlass(s, x + c * TU, y + r * TU);
  const reach = idiv(radius * 3, 2);
  const reach2 = reach * reach;
  for (const it of s.items) {
    if (it.dead || it.holder >= 0) continue;
    const dx = it.x - x;
    const dy = it.y - y;
    if (dx * dx + dy * dy >= reach2) continue;
    if (breakable(it.kind)) {
      breakThing(s, cfg, it);
      continue;
    }
    if (it.kind === 'b' && it.fuse === 0) it.fuse = 12;
    it.vx += (sign(dx) || 1) * px(4);
    it.vy -= px(4);
    it.grounded = false;
    it.onPad = false;
  }
  at('boom', x, y, by, { size: toPixels(radius) });
}

// ------------------------------------------------------------------ items

function updateItems(s: ArenaState, cfg: ArenaConfig): void {
  for (const it of s.items) {
    if (it.dead) continue;
    if (it.kind === 'b' && it.fuse > 0) {
      it.fuse--;
      if (it.fuse === 0) {
        it.dead = true;
        const holder = it.holder >= 0 ? s.fighters[it.holder] : null;
        const spot = holder ? handPoint(s, holder) : { x: it.x, y: it.y - px(5) };
        const by = it.thrower >= 0 ? it.thrower : it.holder;
        if (holder) holder.held = -1;
        explode(s, cfg, spot.x, spot.y, px(46), by, 'b');
        continue;
      }
    }
    if (it.kind === 'x') {
      updateTurret(s, it);
      continue;
    }
    if (it.holder >= 0) {
      const hand = handPoint(s, s.fighters[it.holder]);
      it.x = hand.x;
      it.y = hand.y;
      continue;
    }
    if (it.onPad || WEAPONS[it.kind]?.fixed) continue;
    if (it.thrownT > 0) it.thrownT--;
    it.vy = Math.min(MAX_FALL, it.vy + px(0.3));
    if (it.grounded) it.vx = idiv(it.vx * 80, 100);
    moveBody(s.tiles, it, px(5), px(8), true, 35);
    it.spin = it.grounded ? 0 : it.spin + idiv(it.vx * 120, 256);
    if (it.y > HU + px(40)) {
      it.dead = true;
      continue;
    }
    // A thrown thing that hits a fighter knocks them over, and breaks cans.
    if (it.thrownT > 0 && Math.abs(it.vx) + Math.abs(it.vy) > px(3)) {
      s.fighters.forEach((o, j) => {
        if (it.thrownT === 0 || !o.alive || j === it.thrower || o.ragdoll > 0) return;
        const box = hurtBox(o);
        if (it.x > box.l - px(4) && it.x < box.r + px(4) && it.y > box.t && it.y - px(8) < box.b) {
          toRagdoll(s, o, idiv(it.vx * 70, 100), -px(3));
          it.vx = -idiv(it.vx * 30, 100);
          it.thrownT = 0;
          at('bonk', it.x, it.y, j);
        }
      });
      for (const other of s.items) {
        if (other === it || other.dead || other.holder >= 0 || (other.kind !== 'o' && other.kind !== 'x')) continue;
        if (Math.abs(other.x - it.x) < px(9) && it.y > other.y - (other.kind === 'o' ? px(30) : px(14)) && it.y - px(8) < other.y) {
          breakThing(s, cfg, other);
          at('bonk', it.x, it.y, -1);
        }
      }
    }
  }
  s.items = s.items.filter((it) => !it.dead);
}

function updateTurret(s: ArenaState, it: ArenaItem): void {
  if (s.phase !== 'fight') return;
  if (--it.timer > 0) return;
  it.timer = 100;
  const def = WEAPONS.x;
  const x = it.x + it.facing * px(def.mx - def.hx);
  const y = it.y - px(10);
  addShot(s, { x, y, vx: it.facing * px(6), vy: 0, life: 110, owner: -1, kind: 'n', src: 'x', age: 0 });
  at('shot', x, y, -1, { kind: 'x' });
}

// ------------------------------------------------------------------ shots

function updateShots(s: ArenaState, cfg: ArenaConfig): void {
  for (const b of s.shots) {
    b.age++;
    const sx = idiv(b.vx, 3);
    const sy = idiv(b.vy, 3);
    for (let k = 0; k < 3 && b.life > 0; k++) {
      b.x += sx;
      b.y += sy;
      if (shotStep(s, cfg, b)) break;
    }
    if (b.life > 0) {
      b.life--;
      if (b.life === 0 && b.kind === 'k') explode(s, cfg, b.x, b.y, px(30), b.owner, 'k');
    }
  }
  s.shots = s.shots.filter((b) => b.life > 0);
}

/** Move a shot one small step. Returns true when it stopped. */
function shotStep(s: ArenaState, cfg: ArenaConfig, b: ArenaShot): boolean {
  const stop = () => {
    b.life = 0;
    if (b.kind === 'k') explode(s, cfg, b.x, b.y, px(30), b.owner, 'k');
    return true;
  };
  if (b.y < -px(40) || b.y > HU + px(40) || b.x < -px(40) || b.x > WU + px(40)) {
    b.life = 0;
    return true;
  }
  const t = tileAt(s.tiles, b.x, b.y);
  if (t === Tile.Solid) {
    at('ting', b.x, b.y, -1, { kind: 'wall' });
    return stop();
  }
  if (t === Tile.Glass) {
    if (b.kind === 'k') return stop();
    breakGlass(s, b.x, b.y);
    if (b.kind !== 'v') {
      b.vx = idiv(b.vx * 80, 100);
      b.vy = idiv(b.vy * 80, 100);
    }
  }
  for (const it of s.items) {
    if (it.dead || it.holder >= 0 || !breakable(it.kind)) continue;
    const size = it.kind === 'c' ? px(7) : it.kind === 'x' ? px(8) : px(5);
    const tall = it.kind === 'c' ? px(14) : it.kind === 'o' ? px(30) : px(12);
    if (Math.abs(b.x - it.x) >= size || b.y <= it.y - tall || b.y >= it.y) continue;
    // A turret's own nails fly past the other turrets.
    if (it.kind === 'x' && b.owner < 0) continue;
    if (b.kind === 'k') return stop();
    if (it.kind === 'c' && b.kind !== 'v') {
      it.hp--;
      if (it.hp <= 0) breakThing(s, cfg, it);
      else at('crate', it.x, it.y - px(7), -1);
      b.life = 0;
      return true;
    }
    breakThing(s, cfg, it);
    if (b.kind !== 'v') {
      b.life = 0;
      return true;
    }
  }
  for (let i = 0; i < s.fighters.length; i++) {
    const f = s.fighters[i];
    if (!f.alive) continue;
    if (i === b.owner && b.age < 6) continue;
    const swing = swingBox(s, f);
    if (swing && heldItem(s, f)?.kind === 'r' && inBox(b.x, b.y, swing) && sign(b.vx) !== f.facing) {
      // The rebar sends it back, and now it is the swinger's shot.
      b.vx = -b.vx;
      b.vy = -idiv(b.vy, 2);
      b.owner = i;
      b.age = 0;
      at('ting', b.x, b.y, i);
      continue;
    }
    const lid = lidBox(s, f);
    if (lid && inBox(b.x, b.y, lid) && sign(b.vx) !== f.facing) {
      if (b.kind === 'k') return stop();
      at('ting', b.x, b.y, i, { kind: 'd' });
      b.life = 0;
      return true;
    }
    const box = hurtBox(f);
    if (!inBox(b.x, b.y, box)) continue;
    if (b.kind === 'k') return stop();
    b.life = 0;
    if (f.helmet && b.y < box.t + px(20)) {
      f.helmet = false;
      const cap = addItem(s, 'h', f.x, f.y - px(40), false);
      cap.vx = idiv(b.vx * 30, 100);
      cap.vy = -px(4);
      cap.grounded = false;
      at('helmet', f.x, f.y - px(40), i);
    } else {
      kill(s, i, b.owner, idiv(b.vx * 35, 100), -px(2.5), b.src);
    }
    return true;
  }
  return false;
}

/** The rebar takes out fighters in front of it; the lid knocks them over. */
function updateSwings(s: ArenaState, cfg: ArenaConfig): void {
  s.fighters.forEach((f, i) => {
    const box = swingBox(s, f);
    if (!box) return;
    const kind = heldItem(s, f)?.kind;
    s.fighters.forEach((o, j) => {
      if (j === i || !o.alive || !overlap(box, hurtBox(o))) return;
      if (kind === 'r') kill(s, j, i, f.facing * px(4), -px(3), 'r');
      else if (o.ragdoll === 0) {
        toRagdoll(s, o, f.facing * px(5), -px(3));
        at('bonk', o.x, o.y - px(20), j);
      }
    });
    for (const it of s.items) {
      if (it.dead || it.holder >= 0 || !breakable(it.kind)) continue;
      if (inBox(it.x, it.y - px(6), box)) breakThing(s, cfg, it);
    }
  });
}

// ------------------------------------------------------------------ the round and the match

function isPerson(cfg: ArenaConfig, i: number): boolean {
  return (cfg.bots[i] ?? 0) === 0;
}

function personPressedUse(s: ArenaState, cfg: ArenaConfig): boolean {
  return s.fighters.some((f, i) => isPerson(cfg, i) && f.input & ABtn.Use && !(f.prev & ABtn.Use));
}

function nextLevel(s: ArenaState, cfg: ArenaConfig): void {
  s.orderAt++;
  if (s.orderAt >= s.order.length) {
    s.order = makeOrder(s, cfg.levels.length, s.level);
    s.orderAt = 0;
  }
  s.level = s.order[s.orderAt];
}

/**
 * Play one tick.
 * @param inputs the buttons of each fighter; computer fighters ignore theirs
 * @param events if given, gets the sounds and effects of this tick
 */
export function stepArena(s: ArenaState, cfg: ArenaConfig, inputs: readonly number[], events?: ArenaEvent[]): void {
  out = events ?? null;
  currentCfg = cfg;
  try {
    tick(s, cfg, inputs);
  } finally {
    out = null;
    currentCfg = null;
  }
}

function tick(s: ArenaState, cfg: ArenaConfig, inputs: readonly number[]): void {
  if (s.phase === 'over') return;
  s.tick++;
  s.fighters.forEach((f, i) => {
    f.prev = f.input;
    f.input = f.bot ? botInput(s, cfg, i, botLevel(s, i)) : (inputs[i] ?? 0) & 255;
  });

  if (s.phase === 'scores' || s.phase === 'match') {
    s.phaseT++;
    const people = s.fighters.some((_, i) => isPerson(cfg, i));
    const wait = s.phase === 'scores' ? 30 : 60;
    const done =
      s.phase === 'scores' ? s.phaseT > SCORE_T : !people && s.phaseT > MATCH_T;
    if (done || (personPressedUse(s, cfg) && s.phaseT > wait)) {
      if (s.phase === 'match') {
        for (const f of s.fighters) {
          f.score = 0;
          f.kills = 0;
          f.shouts = 0;
          f.falls = 0;
        }
        s.round = 0;
        s.lastWinner = -1;
      }
      s.phase = 'wipe';
      s.phaseT = 0;
    }
    return;
  }
  if (s.phase === 'wipe') {
    s.phaseT++;
    const half = idiv(WIPE_T, 2);
    if (s.phaseT === half) {
      s.round++;
      nextLevel(s, cfg);
      startRound(s, cfg);
      s.phase = 'wipe';
      s.phaseT = half + 1;
    }
    if (s.phaseT >= WIPE_T) {
      s.phase = 'fight';
      s.phaseT = 0;
      if (out) emit({ type: 'round', x: 0, y: 0, p: -1 });
    }
    return;
  }

  s.roundTick++;
  for (let i = 0; i < s.fighters.length; i++) updateFighter(s, i);
  updateItems(s, cfg);
  updateShots(s, cfg);
  updateSwings(s, cfg);

  if (s.challenge) {
    challengeTick(s, cfg);
    return;
  }
  if (s.phase === 'fight') {
    const alive = s.fighters.filter((f) => f.alive);
    // With one fighter (a practice run), the round never ends by itself.
    const over = s.fighters.length > 1 && (alive.length <= 1 || s.roundTick > ROUND_LIMIT);
    if (over) {
      s.phaseT++;
      if (s.phaseT > END_DELAY || s.roundTick > ROUND_LIMIT) {
        s.winner = alive.length === 1 ? s.fighters.indexOf(alive[0]) : -1;
        s.lastWinner = s.winner;
        if (s.winner >= 0) {
          const champ = s.fighters[s.winner];
          champ.score++;
          if (champ.bot) champ.bot.shoutAt = 20;
        }
        s.phase = 'end';
        s.phaseT = 0;
        if (out) emit({ type: 'win', x: 0, y: 0, p: s.winner });
      }
    }
  } else if (s.phase === 'end') {
    s.phaseT++;
    if (s.phaseT > ZOOM_T) {
      const champ = s.fighters.findIndex((f) => f.score >= targetOf(cfg));
      if (champ >= 0) {
        s.phase = 'match';
        s.winner = champ;
        s.matches++;
        if (out) emit({ type: 'match', x: 0, y: 0, p: champ });
      } else if (s.round % scoreEveryOf(cfg) === 0) s.phase = 'scores';
      else s.phase = 'wipe';
      s.phaseT = 0;
    }
  }
}

function challengeTick(s: ArenaState, cfg: ArenaConfig): void {
  const c = s.challenge!;
  const rules = cfg.challenge!;
  const me = s.fighters[0];
  if (s.phase === 'fight') {
    if (rules.goal === 'reach' && me.alive && s.flagX >= 0) {
      const box = hurtBox(me);
      if (s.flagX > box.l - px(6) && s.flagX < box.r + px(6) && s.flagY > box.t && s.flagY - px(20) < box.b) {
        c.count = 1;
        at('flag', s.flagX, s.flagY - px(20), 0);
      }
    }
    if (c.total > 0 && c.count >= c.total) {
      c.done = true;
      c.time = s.roundTick;
      s.winner = 0;
      s.phase = 'end';
      s.phaseT = 0;
      if (out) emit({ type: 'win', x: 0, y: 0, p: 0 });
    } else if (!me.alive || s.roundTick > rules.limit) {
      c.failed = true;
      c.time = s.roundTick;
      s.winner = -1;
      s.phase = 'end';
      s.phaseT = 0;
      if (out) emit({ type: 'fail', x: 0, y: 0, p: 0 });
    }
  } else if (s.phase === 'end') {
    s.phaseT++;
    if (s.phaseT > ZOOM_T) s.phase = 'over';
  }
}

export { itemById };
