// The fight simulation. `step` advances a fight by one tick (1/60 second).
//
// Rules for this file: whole numbers only, no randomness, no clock, no
// browser code. The same state and inputs must always give the same result.

import { getMove, moveLength, TOSS_MOVE, type CharacterDef, type MoveDef } from './character';
import { approach, FP, idiv } from './fixed';
import { axis, Btn } from './input';
import type { StageDef } from './stage';
import {
  Action,
  MoveSlot,
  Winner,
  type FighterState,
  type Item,
  type Rect,
  type SimEvent,
  type SimState,
} from './types';

export interface MatchConfig {
  stage: StageDef;
  /** One character per player. */
  chars: CharacterDef[];
  /** Items drop into the fight. The fairness tools always play without. */
  items?: boolean;
  /** Starts the fight's random numbers (for item drops). The same seed gives the same drops. */
  seed?: number;
}

export const STOCKS = 3;
/** A match ends after three minutes. Whoever is ahead then wins. */
export const MATCH_TICKS = 3 * 60 * 60;
export const RESPAWN_TICKS = 60;
export const INVULN_TICKS = 120;
/** A combo ends this many ticks after the victim can move again. */
export const COMBO_GRACE = 12;
/** Ground slowdown in units per tick, used while attacking or stunned. */
const FRICTION = 96;

// The shield is the same for every character, so it needs no budget.
/** Shield strength when full, in tenths of a percent of damage. */
export const SHIELD_MAX = 500;
/** Strength lost per tick while the shield is up. */
const SHIELD_DRAIN = 2;
/** Ticks after raising the shield before it blocks. */
export const SHIELD_STARTUP = 2;
/** Ticks a fighter is helpless after their shield breaks. */
export const SHIELD_BREAK_STUN = 120;

/** A dodge roll: how long it lasts, when it cannot be hit, and how it moves. */
export const DODGE_TICKS = 22;
const DODGE_SAFE_FROM = 2;
const DODGE_SAFE_UNTIL = 14;
const DODGE_SPEED = 768;

// A grab (shield + attack) goes through a shield. It is short and slow, and
// missing with it leaves the fighter open. It is the same for everyone.
export const GRAB_STARTUP = 6;
const GRAB_ACTIVE = 2;
/** Ticks stuck after a grab that missed, and after one that worked. */
export const GRAB_MISS_RECOVERY = 24;
const GRAB_HIT_RECOVERY = 8;
/** How far in front of the fighter's middle a grab reaches, in units. The same for every body size. */
const GRAB_REACH = 27 * 256;
/** The throw after a grab. It ignores weight, so it is the same for everyone. */
const THROW = {
  damage: 70,
  kbBase: 1150,
  kbGrowth: 450,
  dirX: 70,
  dirY: -70,
  powerMult: 100,
  ignoreWeight: true,
};

// Attack chains, the same for everyone.
/** Most attacks in one chain. */
export const CHAIN_MAX = 3;

// The super meter, the same for everyone.
/** The meter is full at this much. Dealing 1% damage adds 10. */
export const METER_MAX = 1000;
/** Ticks the whole fight freezes when a super starts. */
export const SUPER_FREEZE = 24;
/** Ticks after one button in which the other still makes a super. */
const SUPER_WINDOW = 3;

// Ledges, the same for everyone.
/** Most ticks a fighter can hang on a ledge before dropping. */
export const LEDGE_HANG_MAX = 180;
/** Ticks after catching a ledge before buttons work. */
const LEDGE_INPUT_LOCK = 8;
/** Ticks a fighter cannot be hit after catching a ledge... */
const LEDGE_INVULN = 30;
/** ...and how long before a catch gives that safety again. */
const LEDGE_INVULN_LOCK = 180;
/** How far from the hands a ledge can be caught. */
const LEDGE_REACH_X = 10 * FP;
const LEDGE_REACH_Y = 10 * FP;

/** Upward speed left after letting go of jump early, in units per tick. */
const JUMP_CUT = 640;

// ---------------------------------------------------------------- events

// Where the current step sends its events. Only set while `step` runs.
let sink: SimEvent[] | null = null;

function emit(
  type: SimEvent['type'],
  player: number,
  x: number,
  y: number,
  power = 0,
  attacker?: number,
): void {
  if (!sink) return;
  const e: SimEvent = { type, player, x, y, power };
  if (attacker !== undefined) e.attacker = attacker;
  sink.push(e);
}

// ---------------------------------------------------------------- set-up

function newFighter(x: number, y: number, facing: number, airJumps: number): FighterState {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    facing,
    grounded: true,
    airJumps,
    jumping: false,
    fastFall: false,
    specialUsed: false,
    action: Action.Free,
    move: MoveSlot.None,
    moveFrame: 0,
    hitMask: 0,
    timer: 0,
    damage: 0,
    stocks: STOCKS,
    combo: 0,
    comboTimer: 0,
    invuln: 0,
    shield: SHIELD_MAX,
    outTick: -1,
    connected: false,
    chainUsed: 0,
    buffered: 0,
    meter: 0,
    superArm: 0,
    ledge: -1,
    ledgeUsed: false,
    ledgeLock: 0,
    bat: 0,
    bomb: 0,
    prevButtons: 0,
  };
}

/** The most fighters in one match. */
export const MAX_PLAYERS = 4;

/** Players 1 and 3 start facing right, players 2 and 4 facing left. */
function startFacing(index: number): number {
  return index % 2 === 0 ? 1 : -1;
}

export function createState(cfg: MatchConfig): SimState {
  const n = cfg.chars.length;
  if (n < 2 || n > MAX_PLAYERS) throw new Error(`a match needs 2 to ${MAX_PLAYERS} fighters, not ${n}`);
  if (cfg.stage.spawns.length < n) throw new Error(`stage ${cfg.stage.name} has no start point for player ${n}`);
  return {
    tick: 0,
    hitstop: 0,
    superFreeze: 0,
    winner: Winner.None,
    fighters: cfg.chars.map((c, i) => {
      const spawn = cfg.stage.spawns[i];
      return newFighter(spawn.x, spawn.y, startFacing(i), c.airJumps);
    }),
    projectiles: [],
    rng: (cfg.seed ?? 1) >>> 0 || 1,
    itemTimer: ITEM_FIRST,
    items: [],
  };
}

export function cloneState(s: SimState): SimState {
  return {
    ...s,
    fighters: s.fighters.map((f) => ({ ...f })),
    projectiles: s.projectiles.map((p) => ({ ...p })),
    items: s.items.map((it) => ({ ...it })),
  };
}

/**
 * A 32-bit fingerprint of the whole state. Equal states give equal hashes.
 * Every field is included by name, so a new field can never be forgotten.
 */
export function hashState(s: SimState): number {
  let h = 0x811c9dc5;
  const add = (n: unknown) => {
    h = Math.imul(h ^ (Number(n) | 0), 0x01000193);
  };
  const addAll = (o: object) => {
    for (const key of Object.keys(o).sort()) {
      const v = (o as Record<string, unknown>)[key];
      if (typeof v === 'number' || typeof v === 'boolean') add(v);
    }
  };
  addAll(s);
  add(s.fighters.length);
  for (const f of s.fighters) addAll(f);
  add(s.projectiles.length);
  for (const p of s.projectiles) addAll(p);
  add(s.items.length);
  for (const it of s.items) addAll(it);
  return h >>> 0;
}

// ----------------------------------------------------------------- boxes

/** The box where a fighter can be hit. */
export function hurtbox(f: FighterState, c: CharacterDef): Rect {
  const half = idiv(c.bodyW, 2);
  return { left: f.x - half, right: f.x + half, top: f.y - c.bodyH, bottom: f.y };
}

function isActive(m: MoveDef, frame: number): boolean {
  return frame >= m.startup && frame < m.startup + m.active;
}

/** The box a fighter's attack would hit with on its current move frame. */
export function moveHitbox(f: FighterState, c: CharacterDef): Rect | null {
  const m = getMove(c, f.move);
  if (!m || m.hit.w === 0) return null;
  const cx = f.x + f.facing * m.hit.x;
  const cy = f.y - m.hit.y;
  const halfW = idiv(m.hit.w, 2);
  const halfH = idiv(m.hit.h, 2);
  return { left: cx - halfW, right: cx + halfW, top: cy - halfH, bottom: cy + halfH };
}

/** The attack box that can hit right now, or null. */
export function activeHitbox(f: FighterState, c: CharacterDef): Rect | null {
  if (f.action !== Action.Attack) return null;
  const m = getMove(c, f.move);
  if (!m || !isActive(m, f.moveFrame)) return null;
  return moveHitbox(f, c);
}

export function projectileBox(x: number, y: number, size: number): Rect {
  const half = idiv(size, 2);
  return { left: x - half, right: x + half, top: y - half, bottom: y + half };
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** The box a grab can catch with right now, or null. */
export function activeGrabBox(f: FighterState, c: CharacterDef): Rect | null {
  if (f.action !== Action.Grab) return null;
  if (f.moveFrame < GRAB_STARTUP || f.moveFrame >= GRAB_STARTUP + GRAB_ACTIVE) return null;
  const far = f.x + f.facing * GRAB_REACH;
  return {
    left: Math.min(f.x, far),
    right: Math.max(f.x, far),
    top: f.y - c.bodyH,
    bottom: f.y,
  };
}

/** True while a shield is up and blocking. */
export function isShielding(f: FighterState): boolean {
  return f.action === Action.Shield && f.moveFrame >= SHIELD_STARTUP;
}

/** True during the part of a dodge roll that cannot be hit. */
export function isDodgeSafe(f: FighterState): boolean {
  return (
    f.action === Action.Dodge && f.moveFrame >= DODGE_SAFE_FROM && f.moveFrame < DODGE_SAFE_UNTIL
  );
}

// --------------------------------------------------------------- control

function endMove(f: FighterState): void {
  f.action = Action.Free;
  f.move = MoveSlot.None;
  f.moveFrame = 0;
  f.hitMask = 0;
  f.connected = false;
  f.chainUsed = 0;
  f.superArm = 0;
}

/**
 * Start an attack.
 * @param chain true when it cancels a move that hit, as the next link of a chain
 */
function startMove(f: FighterState, c: CharacterDef, slot: number, index: number, chain = false): void {
  f.action = Action.Attack;
  f.move = slot;
  f.moveFrame = 0;
  f.hitMask = 0;
  f.connected = false;
  // A borrowed attack counts as the move it borrows, so it cannot be used twice in a chain.
  const bit = 1 << (c.rootSlot[slot] ?? slot);
  f.chainUsed = chain ? f.chainUsed | bit : bit;
  emit('swing', index, f.x, f.y);
}

function startGrab(f: FighterState, index: number): void {
  f.action = Action.Grab;
  f.move = MoveSlot.None;
  f.moveFrame = 0;
  f.hitMask = 0;
  f.connected = false;
  f.chainUsed = 0;
  emit('swing', index, f.x, f.y);
}

/** Start the super: the meter empties and the whole fight freezes for a moment. */
function startSuper(s: SimState, f: FighterState, c: CharacterDef, index: number, chain: boolean): void {
  f.meter = 0;
  f.superArm = 0;
  startMove(f, c, MoveSlot.Super, index, chain);
  s.superFreeze = SUPER_FREEZE;
  emit('super', index, f.x, f.y - idiv(c.bodyH, 2));
}

/** How fast the current move carries the fighter forward (a dash or a rush), or 0. */
function dashSpeed(f: FighterState, c: CharacterDef): number {
  if (f.action !== Action.Attack) return 0;
  if (f.move === MoveSlot.Special && c.special.kind === 'dash' && isActive(c.special, f.moveFrame)) {
    return c.special.speed;
  }
  if (f.move === MoveSlot.Super && c.superMove.kind === 'rush' && isActive(c.superMove, f.moveFrame)) {
    return c.superMove.speed;
  }
  return 0;
}

/** How fast the current move carries the fighter upward (a leap or a rocket), or 0. */
function leapSpeed(f: FighterState, c: CharacterDef): number {
  if (f.action !== Action.Attack) return 0;
  if (f.move === MoveSlot.Special && c.special.kind === 'leap' && isActive(c.special, f.moveFrame)) {
    return c.special.speed;
  }
  if (f.move === MoveSlot.Super && c.superMove.kind === 'rocket' && isActive(c.superMove, f.moveFrame)) {
    return c.superMove.speed;
  }
  return 0;
}

function isDashing(f: FighterState, c: CharacterDef): boolean {
  return dashSpeed(f, c) > 0;
}

/** True while a leap special (or a rocket super) is carrying the fighter upward. */
function isLeaping(f: FighterState, c: CharacterDef): boolean {
  return leapSpeed(f, c) > 0;
}

/** Which attack the buttons ask for, or MoveSlot.None. */
function chooseMove(f: FighterState, c: CharacterDef, input: number, pressed: number): number {
  const dir = axis(input);
  if (pressed & Btn.Special && !f.specialUsed) return MoveSlot.Special;
  if (!(pressed & Btn.Attack)) return MoveSlot.None;
  // Holding a bomb: attack throws it. Holding a bat: ground attacks swing it.
  if (f.bomb > 0) return MoveSlot.Toss;
  if (f.bat > 0 && f.grounded && !(input & Btn.Up)) return MoveSlot.Bat;
  if (f.grounded) {
    if (input & Btn.Up) return MoveSlot.Up;
    if (input & Btn.Down) return MoveSlot.Down;
    // Running flat out: a dash attack.
    if (dir !== 0 && f.vx * dir >= c.runSpeed) return MoveSlot.Dash;
    if (dir !== 0) return MoveSlot.Side;
    return MoveSlot.Neutral;
  }
  if (input & Btn.Up) return MoveSlot.AirUp;
  if (input & Btn.Down) return MoveSlot.AirDown;
  return MoveSlot.Air;
}

/**
 * Start the attack the buttons ask for, if any.
 * @param chain true when this cancels a move that hit
 * @returns true if an attack started
 */
function tryStartMove(
  s: SimState,
  f: FighterState,
  c: CharacterDef,
  input: number,
  pressed: number,
  index: number,
  chain = false,
): boolean {
  const dir = axis(input);
  const both = Btn.Attack | Btn.Special;
  if (f.meter >= METER_MAX && (pressed & both) === both) {
    if (dir !== 0) f.facing = dir;
    startSuper(s, f, c, index, chain);
    return true;
  }
  const slot = chooseMove(f, c, input, pressed);
  if (slot === MoveSlot.None) return false;
  if (chain && f.chainUsed & (1 << (c.rootSlot[slot] ?? slot))) return false;
  if (dir !== 0) f.facing = dir;
  // A leap takes the fighter into the air, so it always uses up the special.
  if (slot === MoveSlot.Special && (!f.grounded || c.special.kind === 'leap')) f.specialUsed = true;
  if (slot === MoveSlot.Bat) f.bat--;
  startMove(f, c, slot, index, chain);
  // With a full meter, the other button pressed a moment later still makes a super.
  if (f.meter >= METER_MAX) f.superArm = SUPER_WINDOW;
  return true;
}

function freeControl(
  f: FighterState,
  c: CharacterDef,
  input: number,
  pressed: number,
  index: number,
): void {
  const dir = axis(input);
  if (dir !== 0) f.facing = dir;
  if (f.grounded) {
    f.vx = approach(f.vx, dir * c.runSpeed, c.groundAccel);
    if (pressed & Btn.Jump) {
      f.vy = -c.jumpVel;
      f.grounded = false;
      f.airJumps = c.airJumps;
      f.jumping = true;
      emit('jump', index, f.x, f.y);
    }
  } else {
    const accel = dir !== 0 ? c.airAccel : idiv(c.airAccel, 3);
    f.vx = approach(f.vx, dir * c.airSpeed, accel);
    if (pressed & Btn.Jump && f.airJumps > 0) {
      f.vy = -c.airJumpVel;
      f.airJumps--;
      f.jumping = true;
      f.fastFall = false;
      emit('jump', index, f.x, f.y);
    }
    if (pressed & Btn.Down && f.vy > 0) f.fastFall = true;
  }
}

function attackControl(s: SimState, index: number, c: CharacterDef, input: number, stage: StageDef): void {
  const f = s.fighters[index];
  const dash = dashSpeed(f, c);
  const leap = leapSpeed(f, c);
  if (dash > 0) {
    f.vx = f.facing * dash;
    f.vy = 0;
    // A rush super started on the ground stops at the edge instead of
    // running off it: it is a ground attack, not a way to fall.
    if (f.move === MoveSlot.Super && f.grounded && !standsOn(stage, c, f.x + f.vx, f.y)) {
      f.vx = 0;
    }
  } else if (leap > 0) {
    // Up fast, forward a little.
    f.vx = f.facing * idiv(leap, 3);
    f.vy = -leap;
    f.grounded = false;
    f.jumping = false;
  } else if (f.grounded) {
    f.vx = approach(f.vx, 0, FRICTION);
  } else {
    f.vx = approach(f.vx, axis(input) * c.airSpeed, idiv(c.airAccel, 2));
  }

  const sp = c.special;
  // Each fighter may have one shot flying at a time, so nobody can fill the
  // screen with tiny rapid shots.
  const canShoot = !s.projectiles.some((p) => p.owner === index && !p.big);
  if (
    canShoot &&
    f.move === MoveSlot.Special &&
    sp.kind === 'projectile' &&
    f.moveFrame === sp.startup
  ) {
    const x = f.x + f.facing * idiv(c.bodyW + sp.size, 2);
    const y = f.y - idiv(c.bodyH * 6, 10);
    s.projectiles.push({ owner: index, x, y, vx: f.facing * sp.speed, life: sp.life, big: false });
    emit('shoot', index, x, y);
  }
  if (f.move === MoveSlot.Toss && f.moveFrame === TOSS_MOVE.startup && f.bomb > 0) {
    s.items.push({
      kind: ItemKind.Bomb,
      x: f.x + f.facing * idiv(c.bodyW, 2),
      y: f.y - idiv(c.bodyH * 7, 10),
      vx: f.facing * TOSS_SPEED,
      vy: -TOSS_LIFT,
      grounded: false,
      fuse: f.bomb,
      owner: index,
      safe: TOSS_SAFE,
    });
    f.bomb = 0;
    emit('shoot', index, f.x, f.y);
  }
  const sup = c.superMove;
  if (f.move === MoveSlot.Super && sup.kind === 'blast' && f.moveFrame === sup.startup) {
    const x = f.x + f.facing * idiv(c.bodyW + sup.size, 2);
    const y = f.y - idiv(c.bodyH, 2);
    s.projectiles.push({ owner: index, x, y, vx: f.facing * sup.speed, life: sup.life, big: true });
    emit('shoot', index, x, y);
  }
}

/** True if a fighter with its feet at (x, y) would stand on ground or a platform. */
function standsOn(stage: StageDef, c: CharacterDef, x: number, y: number): boolean {
  const half = idiv(c.bodyW, 2);
  for (const b of stage.solids) {
    if (y === b.top && x + half > b.left && x - half < b.right) return true;
  }
  for (const p of stage.platforms) {
    if (y === p.y && x >= p.x1 && x <= p.x2) return true;
  }
  return false;
}

function respawn(f: FighterState, c: CharacterDef, stage: StageDef, index: number): void {
  const stocks = f.stocks;
  const meter = f.meter;
  const fresh = newFighter(stage.spawns[index].x, stage.respawnY, startFacing(index), c.airJumps);
  Object.assign(f, fresh);
  f.stocks = stocks;
  f.meter = meter;
  f.grounded = false;
  f.invuln = INVULN_TICKS;
}

/** A broken shield leaves the fighter stunned and open. */
function breakShield(f: FighterState, index: number): void {
  f.shield = idiv(SHIELD_MAX, 2);
  f.action = Action.Hitstun;
  f.timer = SHIELD_BREAK_STUN;
  f.moveFrame = 0;
  f.vx = 0;
  f.vy = -1200;
  f.grounded = false;
  emit('shieldbreak', index, f.x, f.y);
}

// ---------------------------------------------------------------- ledges

/** A corner a fighter can hang from. `side` is -1 for a left corner, 1 for a right one. */
export interface Ledge {
  x: number;
  y: number;
  side: number;
}

const ledgeCache = new WeakMap<StageDef, Ledge[]>();

/** The ledges of a stage: the two top corners of every solid block. */
export function ledgesOf(stage: StageDef): Ledge[] {
  let list = ledgeCache.get(stage);
  if (!list) {
    list = [];
    for (const s of stage.solids) {
      list.push({ x: s.left, y: s.top, side: -1 });
      list.push({ x: s.right, y: s.top, side: 1 });
    }
    ledgeCache.set(stage, list);
  }
  return list;
}

/** Let go of a ledge, without climbing. */
function leaveLedge(f: FighterState): void {
  f.action = Action.Free;
  f.ledge = -1;
  f.moveFrame = 0;
  // Ledge safety ends the moment the fighter lets go.
  if (f.invuln <= LEDGE_INVULN) f.invuln = 0;
}

function ledgeControl(f: FighterState, c: CharacterDef, stage: StageDef, input: number, pressed: number, index: number): void {
  const ledge = ledgesOf(stage)[f.ledge];
  f.moveFrame++;
  if (!ledge || f.moveFrame >= LEDGE_HANG_MAX) {
    leaveLedge(f);
    return;
  }
  if (f.moveFrame < LEDGE_INPUT_LOCK) return;
  const toward = -ledge.side;
  const dir = axis(pressed);
  if (pressed & Btn.Jump) {
    leaveLedge(f);
    f.vy = -c.jumpVel;
    f.vx = toward * idiv(c.airSpeed, 2);
    f.jumping = true;
    emit('jump', index, f.x, f.y);
  } else if (pressed & Btn.Up || dir === toward) {
    // Climb up onto the stage.
    leaveLedge(f);
    f.x = ledge.x + toward * (idiv(c.bodyW, 2) + 2 * FP);
    f.y = ledge.y;
    f.vx = 0;
    f.vy = 0;
    f.grounded = true;
    f.airJumps = c.airJumps;
    f.specialUsed = false;
    emit('land', index, f.x, f.y);
  } else if (pressed & Btn.Down || dir === -toward) {
    leaveLedge(f);
  }
  void input;
}

/**
 * Catch ledges. Decided after everyone has moved, so player order never
 * matters. A falling fighter who is free to act, or at the end of a move,
 * catches a ledge near their hands; one who arrives at a taken ledge knocks
 * the holder off.
 */
function catchLedges(s: SimState, cfg: MatchConfig, inputs: readonly number[]): void {
  const ledges = ledgesOf(cfg.stage);
  if (ledges.length === 0) return;
  const holder = new Array<number>(ledges.length).fill(-1);
  s.fighters.forEach((f, i) => {
    if (f.action === Action.Ledge && f.ledge >= 0) holder[f.ledge] = i;
  });
  const best = new Array<number>(ledges.length).fill(-1);
  const bestDist = new Array<number>(ledges.length).fill(0);
  s.fighters.forEach((f, i) => {
    const c = cfg.chars[i];
    // Free to act, or in the ending of a move (never while it can still hit).
    const m = f.action === Action.Attack ? getMove(c, f.move) : null;
    const ending = m !== null && f.moveFrame >= m.startup + m.active;
    if ((f.action !== Action.Free && !ending) || f.grounded || f.vy <= 0 || f.ledgeUsed) return;
    if ((inputs[i] ?? 0) & Btn.Down) return;
    const half = idiv(c.bodyW, 2);
    const hands = f.y - idiv(c.bodyH * 3, 4);
    let pick = -1;
    let pickDist = 0;
    ledges.forEach((l, k) => {
      const dy = Math.abs(hands - l.y);
      if (dy > LEDGE_REACH_Y) return;
      const out = (f.x - l.x) * l.side;
      if (out < 0 || out > half + LEDGE_REACH_X) return;
      const dist = dy + out;
      if (pick < 0 || dist < pickDist) {
        pick = k;
        pickDist = dist;
      }
    });
    if (pick < 0) return;
    if (best[pick] < 0 || pickDist < bestDist[pick]) {
      best[pick] = i;
      bestDist[pick] = pickDist;
    }
  });
  best.forEach((i, k) => {
    if (i < 0) return;
    const l = ledges[k];
    const old = holder[k];
    if (old >= 0 && old !== i) {
      // The newcomer knocks the holder off.
      const h = s.fighters[old];
      leaveLedge(h);
      h.ledgeUsed = true;
      h.vy = 0;
      h.vx = l.side * 256;
    }
    const f = s.fighters[i];
    const c = cfg.chars[i];
    endMove(f);
    f.action = Action.Ledge;
    f.ledge = k;
    f.moveFrame = 0;
    f.vx = 0;
    f.vy = 0;
    f.facing = -l.side;
    f.x = l.x + l.side * idiv(c.bodyW, 2);
    f.y = l.y + idiv(c.bodyH * 3, 4);
    f.jumping = false;
    f.fastFall = false;
    f.ledgeUsed = true;
    if (f.ledgeLock === 0) {
      f.invuln = Math.max(f.invuln, LEDGE_INVULN);
      f.ledgeLock = LEDGE_INVULN_LOCK;
    }
    emit('ledge', i, l.x, l.y);
  });
}

function control(s: SimState, index: number, input: number, cfg: MatchConfig): void {
  const f = s.fighters[index];
  const c = cfg.chars[index];
  // A button pressed during a freeze still counts now.
  const pressed = (input & ~f.prevButtons) | f.buffered;
  f.buffered = 0;

  if (f.invuln > 0) f.invuln--;
  if (f.ledgeLock > 0) f.ledgeLock--;

  if (f.action === Action.Dead) {
    if (f.stocks > 0) {
      f.timer--;
      if (f.timer <= 0) respawn(f, c, cfg.stage, index);
    }
    return;
  }

  if (f.comboTimer > 0) {
    f.comboTimer--;
    if (f.comboTimer === 0) f.combo = 0;
  }
  if (f.action !== Action.Shield && f.shield < SHIELD_MAX) f.shield++;

  if (f.action === Action.Hitstun) {
    f.timer--;
    f.vx -= idiv(f.vx * 3, 100);
    if (f.grounded) f.vx = approach(f.vx, 0, FRICTION);
    if (f.timer <= 0) f.action = Action.Free;
    return;
  }

  if (f.action === Action.Ledge) {
    ledgeControl(f, c, cfg.stage, input, pressed, index);
    return;
  }

  if (f.action === Action.Dodge) {
    f.moveFrame++;
    if (f.moveFrame >= DODGE_SAFE_UNTIL) f.vx = approach(f.vx, 0, FRICTION * 2);
    if (f.moveFrame >= DODGE_TICKS || !f.grounded) {
      f.action = Action.Free;
      f.moveFrame = 0;
    }
    return;
  }

  if (f.action === Action.Grab) {
    f.moveFrame++;
    f.vx = approach(f.vx, 0, FRICTION);
    const recovery = f.hitMask !== 0 ? GRAB_HIT_RECOVERY : GRAB_MISS_RECOVERY;
    if (f.moveFrame < GRAB_STARTUP + GRAB_ACTIVE + recovery && f.grounded) return;
    endMove(f);
  }

  if (f.action === Action.Shield) {
    f.moveFrame++;
    f.vx = approach(f.vx, 0, FRICTION);
    f.shield -= SHIELD_DRAIN;
    const roll = axis(pressed);
    if (f.shield <= 0) {
      breakShield(f, index);
      return;
    }
    if (pressed & Btn.Attack && f.grounded) {
      startGrab(f, index);
      return;
    }
    if (!f.grounded || !(input & Btn.Shield)) {
      // Shield dropped: free to act again on this same tick.
      f.action = Action.Free;
      f.moveFrame = 0;
    } else if (roll !== 0) {
      f.action = Action.Dodge;
      f.moveFrame = 0;
      f.vx = roll * DODGE_SPEED;
      emit('dodge', index, f.x, f.y);
      return;
    } else {
      return;
    }
  }

  if (f.action === Action.Attack) {
    const m = getMove(c, f.move);
    f.moveFrame++;
    if (m && f.superArm > 0) {
      // The second button of a super, a moment after the first.
      f.superArm--;
      const other = f.move === MoveSlot.Special ? Btn.Attack : Btn.Special;
      if (f.meter >= METER_MAX && pressed & other && f.moveFrame <= m.startup && f.move !== MoveSlot.Super) {
        const wasChain = f.chainUsed !== (1 << (c.rootSlot[f.move] ?? f.move));
        startSuper(s, f, c, index, wasChain);
        attackControl(s, index, c, input, cfg.stage);
        return;
      }
    }
    // Attack chains: once a normal attack really hits, its ending can be
    // cancelled into a different attack. The special and the super end a chain.
    const chainable =
      m !== null &&
      f.connected &&
      f.move !== MoveSlot.Special &&
      f.move !== MoveSlot.Super &&
      f.move !== MoveSlot.Bat &&
      f.move !== MoveSlot.Toss &&
      f.moveFrame >= m.startup + m.active &&
      popcount(f.chainUsed) < CHAIN_MAX;
    if (chainable && pressed & (Btn.Attack | Btn.Special)) {
      if (tryStartMove(s, f, c, input, pressed, index, true)) {
        attackControl(s, index, c, input, cfg.stage);
        return;
      }
    } else if (m && f.connected && f.moveFrame < m.startup + m.active) {
      // Pressed a little early, while the hit is still out: keep the press
      // until the chain opens.
      f.buffered |= pressed & (Btn.Attack | Btn.Special);
    }
    if (!m || f.moveFrame >= moveLength(m)) endMove(f);
  }
  if (f.action === Action.Free && f.grounded && input & Btn.Shield) {
    if (pressed & Btn.Attack) {
      startGrab(f, index);
      return;
    }
    f.action = Action.Shield;
    f.move = MoveSlot.None;
    f.moveFrame = 0;
    return;
  }
  if (f.action === Action.Free) tryStartMove(s, f, c, input, pressed, index);
  if (f.action === Action.Free) freeControl(f, c, input, pressed, index);
  else attackControl(s, index, c, input, cfg.stage);
}

/** How many bits are set. */
function popcount(n: number): number {
  let count = 0;
  for (let v = n; v; v &= v - 1) count++;
  return count;
}

// --------------------------------------------------------------- physics

function land(f: FighterState, c: CharacterDef, top: number, index: number): void {
  if (f.vy > 512) emit('land', index, f.x, top);
  f.y = top;
  f.vy = 0;
  f.grounded = true;
  f.airJumps = c.airJumps;
  f.jumping = false;
  f.fastFall = false;
  f.specialUsed = false;
  f.ledgeUsed = false;
  // An attack started in the air keeps going after landing. If landing cut
  // it short, a move could be priced as slow and still be safe.
}

function physics(
  f: FighterState,
  c: CharacterDef,
  stage: StageDef,
  input: number,
  index: number,
): void {
  if (f.action === Action.Dead || f.action === Action.Ledge) return;
  const half = idiv(c.bodyW, 2);

  // Sideways movement, then get pushed out of solid blocks.
  f.x += f.vx;
  for (const s of stage.solids) {
    const inside =
      f.y > s.top && f.y - c.bodyH < s.bottom && f.x + half > s.left && f.x - half < s.right;
    if (inside) {
      f.x = f.x < idiv(s.left + s.right, 2) ? s.left - half : s.right + half;
      f.vx = 0;
    }
  }

  // Holding down lets a fighter drop through thin platforms.
  const down = (input & Btn.Down) !== 0;
  const dropping = down && f.action === Action.Free;
  const passing = down && f.action !== Action.Hitstun;

  if (f.grounded) {
    let supported = false;
    for (const s of stage.solids) {
      if (f.y === s.top && f.x + half > s.left && f.x - half < s.right) supported = true;
    }
    if (!dropping) {
      for (const p of stage.platforms) {
        if (f.y === p.y && f.x >= p.x1 && f.x <= p.x2) supported = true;
      }
    }
    if (!supported) f.grounded = false;
  }

  if (f.grounded) {
    f.vy = 0;
    return;
  }

  // Letting go of jump while still rising cuts the jump short (a short hop).
  if (f.jumping) {
    if (f.vy >= 0 || f.action === Action.Hitstun) {
      f.jumping = false;
    } else if (!(input & Btn.Jump)) {
      f.jumping = false;
      if (f.vy < -JUMP_CUT) f.vy = -JUMP_CUT;
    }
  }

  if (!isDashing(f, c) && !isLeaping(f, c)) {
    const maxFall = f.fastFall ? idiv(c.maxFall * 8, 5) : c.maxFall;
    if (f.vy < maxFall) f.vy = Math.min(f.vy + c.gravity, maxFall);
  }

  const prevY = f.y;
  f.y += f.vy;

  if (f.vy >= 0) {
    // Land on the highest surface the feet crossed this tick.
    let top: number | null = null;
    for (const s of stage.solids) {
      const crossed = prevY <= s.top && f.y >= s.top;
      if (crossed && f.x + half > s.left && f.x - half < s.right) {
        if (top === null || s.top < top) top = s.top;
      }
    }
    if (!passing) {
      for (const p of stage.platforms) {
        const crossed = prevY <= p.y && f.y >= p.y;
        if (crossed && f.x >= p.x1 && f.x <= p.x2) {
          if (top === null || p.y < top) top = p.y;
        }
      }
    }
    if (top !== null) land(f, c, top, index);
  } else {
    // Bump the head on the underside of solid blocks.
    for (const s of stage.solids) {
      const prevHead = prevY - c.bodyH;
      const head = f.y - c.bodyH;
      if (prevHead >= s.bottom && head < s.bottom && f.x + half > s.left && f.x - half < s.right) {
        f.y = s.bottom + c.bodyH;
        f.vy = 0;
      }
    }
  }
}

/** How fast two overlapping fighters slide apart, in units per tick. */
const PUSH_SPEED = 192;

/**
 * Two fighters standing in the same spot gently push each other apart, so
 * they never hide inside one another. Rolling and dashing pass through.
 * Every pair is checked, and all pushes are added up before any is applied,
 * so player order never matters.
 */
function separate(s: SimState, cfg: MatchConfig): void {
  const n = s.fighters.length;
  const pushes = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = s.fighters[i];
      const b = s.fighters[j];
      if (a.action === Action.Dead || b.action === Action.Dead) continue;
      if (!a.grounded || !b.grounded || a.y !== b.y) continue;
      if (a.action === Action.Dodge || b.action === Action.Dodge) continue;
      if (isDashing(a, cfg.chars[i]) || isDashing(b, cfg.chars[j])) continue;
      // They may overlap a little before the push starts.
      const room = idiv((cfg.chars[i].bodyW + cfg.chars[j].bodyW) * 3, 10);
      const overlap = room - Math.abs(a.x - b.x);
      if (overlap <= 0) continue;
      const push = Math.min(PUSH_SPEED, idiv(overlap + 1, 2));
      const aIsLeft = a.x <= b.x;
      pushes[i] += aIsLeft ? -push : push;
      pushes[j] += aIsLeft ? push : -push;
    }
  }
  for (let i = 0; i < n; i++) s.fighters[i].x += pushes[i];
}

// ------------------------------------------------------------------ hits

export interface Hit {
  /** Tenths of a percent, before combo scaling. */
  damage: number;
  kbBase: number;
  kbGrowth: number;
  /** Launch direction on screen: positive dirX is right, positive dirY is down. */
  dirX: number;
  dirY: number;
  /** The attacker's power, in percent. */
  powerMult: number;
  /** A throw launches every fighter the same, whatever they weigh. */
  ignoreWeight?: boolean;
}

/** Apply one hit to a fighter: damage, knockback, hitstun and combo rules. */
export function applyHit(v: FighterState, vc: CharacterDef, hit: Hit): void {
  // Combo rule 1: every hit in a combo does less damage than the one before.
  const damageScale = Math.max(40, 100 - 12 * v.combo);
  v.damage += idiv(hit.damage * hit.powerMult * damageScale, 10000);

  let kb = hit.kbBase + idiv(hit.kbGrowth * v.damage, 1000);
  kb = idiv(kb * hit.powerMult, 100);
  if (!hit.ignoreWeight) kb = idiv(kb * 100, vc.weight);
  v.vx = idiv(kb * hit.dirX, 100);
  v.vy = idiv(kb * hit.dirY, 100);

  // Combo rule 2: hitstun gets shorter during a combo, so combos must end.
  const stunScale = Math.max(25, 100 - 13 * v.combo);
  const stun = idiv((6 + idiv(kb * 4, 256)) * stunScale, 100);

  v.action = Action.Hitstun;
  v.timer = stun;
  v.move = MoveSlot.None;
  v.moveFrame = 0;
  v.hitMask = 0;
  v.connected = false;
  v.chainUsed = 0;
  v.superArm = 0;
  v.ledge = -1;
  v.ledgeUsed = false;
  v.fastFall = false;
  v.jumping = false;
  v.specialUsed = false;
  v.combo++;
  v.comboTimer = stun + COMBO_GRACE;
  if (v.vy < 0) v.grounded = false;
  else if (v.grounded) v.vy = 0;
}

/** A hit lands on a raised shield: no damage, but the shield wears down. */
function blockHit(v: FighterState, hit: Hit, index: number): void {
  v.shield -= idiv(hit.damage * hit.powerMult * 12, 1000);
  v.vx = hit.dirX < 0 ? -320 : 320;
  if (v.shield <= 0) breakShield(v, index);
}

function canBeHit(f: FighterState): boolean {
  return f.action !== Action.Dead && f.invuln === 0 && !isDodgeSafe(f);
}

function moveProjectiles(s: SimState, cfg: MatchConfig): void {
  const blast = cfg.stage.blast;
  for (const p of s.projectiles) {
    p.x += p.vx;
    p.life--;
    if (p.x < blast.left || p.x > blast.right) p.life = 0;
  }
  s.projectiles = s.projectiles.filter((p) => p.life > 0);
}

function resolveHits(s: SimState, cfg: MatchConfig): void {
  // Collect every hit first, then apply them, so player order never matters.
  const hits: { attacker: number; victim: number; hit: Hit; x: number; y: number; grab?: boolean; melee?: boolean }[] = [];
  const n = s.fighters.length;

  // Grabs: they catch one fighter, even behind a shield. The nearest one wins.
  for (let i = 0; i < n; i++) {
    const a = s.fighters[i];
    const box = activeGrabBox(a, cfg.chars[i]);
    if (!box || a.hitMask !== 0) continue;
    let caught = -1;
    for (let j = 0; j < n; j++) {
      const v = s.fighters[j];
      if (j === i || !canBeHit(v) || !overlaps(box, hurtbox(v, cfg.chars[j]))) continue;
      if (caught < 0 || Math.abs(v.x - a.x) < Math.abs(s.fighters[caught].x - a.x)) caught = j;
    }
    if (caught < 0) continue;
    const v = s.fighters[caught];
    a.hitMask |= 1 << caught;
    hits.push({
      attacker: i,
      victim: caught,
      grab: true,
      x: v.x,
      y: v.y - idiv(cfg.chars[caught].bodyH, 2),
      hit: { ...THROW, dirX: THROW.dirX * a.facing },
    });
  }

  // Attacks: one swing can hit every fighter it touches, each of them once.
  for (let i = 0; i < n; i++) {
    const a = s.fighters[i];
    const ac = cfg.chars[i];
    const box = activeHitbox(a, ac);
    const m = getMove(ac, a.move);
    if (!box || !m) continue;
    for (let j = 0; j < n; j++) {
      const v = s.fighters[j];
      if (j === i || a.hitMask & (1 << j) || !canBeHit(v)) continue;
      const target = hurtbox(v, cfg.chars[j]);
      if (!overlaps(box, target)) continue;
      a.hitMask |= 1 << j;
      // A super is the same for everyone: it ignores power and weight.
      const isSuper = a.move === MoveSlot.Super;
      const isItem = a.move === MoveSlot.Bat;
      hits.push({
        attacker: i,
        victim: j,
        melee: true,
        // The middle of where the two boxes overlap.
        x: idiv(Math.max(box.left, target.left) + Math.min(box.right, target.right), 2),
        y: idiv(Math.max(box.top, target.top) + Math.min(box.bottom, target.bottom), 2),
        hit: {
          damage: m.damage,
          kbBase: m.kbBase,
          kbGrowth: m.kbGrowth,
          dirX: m.dirX * a.facing,
          dirY: m.dirY,
          powerMult: isSuper || isItem ? 100 : ac.powerMult,
          ignoreWeight: isSuper,
        },
      });
    }
  }

  // Shots: each hits the first fighter it touches, then is gone.
  for (const p of s.projectiles) {
    const owner = cfg.chars[p.owner];
    const sp = p.big ? owner.superMove : owner.special;
    if (sp.kind !== 'projectile' && sp.kind !== 'blast') continue;
    for (let victim = 0; victim < n && p.life > 0; victim++) {
      const v = s.fighters[victim];
      if (victim === p.owner || !canBeHit(v)) continue;
      if (!overlaps(projectileBox(p.x, p.y, sp.size), hurtbox(v, cfg.chars[victim]))) continue;
      p.life = 0;
      hits.push({
        attacker: p.owner,
        victim,
        x: p.x,
        y: p.y,
        hit: {
          damage: sp.damage,
          kbBase: sp.kbBase,
          kbGrowth: sp.kbGrowth,
          dirX: sp.dirX * (p.vx < 0 ? -1 : 1),
          dirY: sp.dirY,
          powerMult: p.big ? 100 : owner.powerMult,
          ignoreWeight: p.big,
        },
      });
    }
  }
  s.projectiles = s.projectiles.filter((p) => p.life > 0);

  for (const h of hits) {
    const v = s.fighters[h.victim];
    if (isShielding(v) && !h.grab) {
      blockHit(v, h.hit, h.victim);
      emit('block', h.victim, h.x, h.y, 0, h.attacker);
      s.hitstop = Math.max(s.hitstop, 3);
    } else {
      const before = v.damage;
      applyHit(v, cfg.chars[h.victim], h.hit);
      dropHeld(s, v, cfg.chars[h.victim]);
      const dealt = v.damage - before;
      const a = s.fighters[h.attacker];
      // A melee hit that really landed opens an attack chain.
      if (h.melee && a.action === Action.Attack) a.connected = true;
      // The meter fills from damage dealt, and slower from damage taken.
      if (!(h.melee && a.move === MoveSlot.Super) && !(h.hit.ignoreWeight && !h.grab)) {
        a.meter = Math.min(METER_MAX, a.meter + dealt);
      }
      v.meter = Math.min(METER_MAX, v.meter + idiv(dealt, 2));
      emit('hit', h.victim, h.x, h.y, dealt, h.attacker);
      // A short freeze makes a hit feel heavy. Bigger hits freeze longer.
      s.hitstop = Math.max(s.hitstop, Math.min(10, 2 + idiv(dealt, 30)));
    }
  }
}

function checkKnockouts(s: SimState, cfg: MatchConfig): void {
  const blast = cfg.stage.blast;
  for (let i = 0; i < s.fighters.length; i++) {
    const f = s.fighters[i];
    if (f.action === Action.Dead) continue;
    if (f.x < blast.left || f.x > blast.right || f.y < blast.top || f.y > blast.bottom) {
      emit('ko', i, f.x, f.y);
      f.stocks--;
      f.meter = idiv(f.meter, 2);
      f.ledge = -1;
      f.bat = 0;
      f.bomb = 0;
      f.action = Action.Dead;
      f.timer = RESPAWN_TICKS;
      f.move = MoveSlot.None;
      f.vx = 0;
      f.vy = 0;
      f.grounded = false;
      if (f.stocks <= 0) f.outTick = s.tick;
    }
  }
  s.winner = decideWinner(s);
  if (s.winner !== Winner.None) emit('end', s.winner, 0, 0);
}

/**
 * The last fighter with stocks left wins. When time is up, the most stocks
 * wins, then the least damage; a tie at the top is a draw.
 */
function decideWinner(s: SimState): number {
  const alive: number[] = [];
  s.fighters.forEach((f, i) => {
    if (f.stocks > 0) alive.push(i);
  });
  if (alive.length === 0) return Winner.Draw;
  if (alive.length === 1) return alive[0];
  if (s.tick < MATCH_TICKS) return Winner.None;
  let best: number[] = [];
  for (const i of alive) {
    const f = s.fighters[i];
    const b = best.length ? s.fighters[best[0]] : null;
    if (!b || f.stocks > b.stocks || (f.stocks === b.stocks && f.damage < b.damage)) best = [i];
    else if (f.stocks === b.stocks && f.damage === b.damage) best.push(i);
  }
  return best.length === 1 ? best[0] : Winner.Draw;
}

/**
 * Where each fighter finished: 1 for the winner, then by who lasted longer.
 * Fighters still in at the end are ranked by stocks, then damage.
 */
export function placings(s: SimState): number[] {
  const order = s.fighters.map((_, i) => i);
  const key = (i: number) => {
    const f = s.fighters[i];
    return f.outTick < 0 ? [1, f.stocks, -f.damage] : [0, f.outTick, 0];
  };
  order.sort((a, b) => {
    if (a === s.winner) return -1;
    if (b === s.winner) return 1;
    const ka = key(a);
    const kb = key(b);
    for (let k = 0; k < 3; k++) if (ka[k] !== kb[k]) return kb[k] - ka[k];
    return 0;
  });
  const places = new Array<number>(s.fighters.length);
  order.forEach((player, rank) => (places[player] = rank + 1));
  return places;
}

// ----------------------------------------------------------------- items

/** The kinds of item. */
export const ItemKind = {
  /** Heals FOOD_HEAL damage when picked up. */
  Food: 0,
  /** The next BAT_SWINGS ground attacks are a big bat swing. */
  Bat: 1,
  /** Held, then thrown with attack. Explodes on contact or when its fuse runs out. */
  Bomb: 2,
} as const;

/** Ticks before the first item drops. */
const ITEM_FIRST = 480;
/** Ticks between drops: this, plus up to ITEM_EVERY_EXTRA more. */
const ITEM_EVERY = 600;
const ITEM_EVERY_EXTRA = 300;
/** Most items lying around at once. */
const MAX_ITEMS = 2;
/** Damage healed by food, in tenths of a percent. */
export const FOOD_HEAL = 150;
/** Swings a bat gives. */
export const BAT_SWINGS = 3;
/** Ticks before a bomb explodes by itself, from when it drops. */
export const BOMB_FUSE = 300;
/** Speed of a thrown bomb, forward and up, in units per tick. */
const TOSS_SPEED = 6 * FP;
const TOSS_LIFT = FP;
/** Ticks a thrown bomb cannot hurt the one who threw it. */
const TOSS_SAFE = 12;
const ITEM_GRAVITY = 40;
const ITEM_MAX_FALL = 1500;
/** The size of an item's box, in units. */
export const ITEM_SIZE = 14 * FP;
/** How far an explosion reaches from its middle, in units. */
const BLAST_RADIUS = 26 * FP;
/** An explosion: the same for everyone. */
const BLAST = { damage: 140, kbBase: 1280, kbGrowth: 1536, powerMult: 100 };

/** A random number from the fight's own generator (xorshift). Same seed, same numbers. */
function nextRandom(s: SimState): number {
  let x = s.rng;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  s.rng = x >>> 0;
  return s.rng;
}

function itemBox(it: Item): Rect {
  const half = idiv(ITEM_SIZE, 2);
  return { left: it.x - half, right: it.x + half, top: it.y - ITEM_SIZE, bottom: it.y };
}

/** Drop a new item at a random spot above the ground. */
function spawnItem(s: SimState, cfg: MatchConfig): void {
  const solids = cfg.stage.solids;
  if (solids.length === 0) return;
  const ground = solids[nextRandom(s) % solids.length];
  const margin = 20 * FP;
  const width = Math.max(1, ground.right - ground.left - 2 * margin);
  const x = ground.left + margin + (nextRandom(s) % width);
  const kind = nextRandom(s) % 3;
  s.items.push({ kind, x, y: -20 * FP, vx: 0, vy: 0, grounded: false, fuse: BOMB_FUSE, owner: -1, safe: 0 });
}

/** An explosion: hits everyone close enough, shields block it. */
function explode(s: SimState, cfg: MatchConfig, x: number, y: number, owner: number): void {
  emit('boom', owner, x, y);
  s.fighters.forEach((v, i) => {
    if (!canBeHit(v)) return;
    const c = cfg.chars[i];
    const cx = v.x;
    const cy = v.y - idiv(c.bodyH, 2);
    const dx = cx - x;
    const dy = cy - y;
    // Close enough: compare squared distances in pixels, to stay in whole numbers.
    const px = idiv(dx, FP);
    const py = idiv(dy, FP);
    const reach = idiv(BLAST_RADIUS, FP) + idiv(c.bodyW, 2 * FP);
    if (px * px + py * py > reach * reach) return;
    const hit: Hit = { ...BLAST, dirX: dx >= 0 ? 70 : -70, dirY: -70 };
    if (isShielding(v)) {
      blockHit(v, hit, i);
      emit('block', i, cx, cy, 0, owner >= 0 ? owner : undefined);
    } else {
      const before = v.damage;
      applyHit(v, c, hit);
      dropHeld(s, v, c);
      emit('hit', i, cx, cy, v.damage - before, owner >= 0 && owner !== i ? owner : undefined);
    }
    s.hitstop = Math.max(s.hitstop, 8);
  });
}

/** A fighter who is hit or knocked out lets go of a bomb (still lit) and loses a bat. */
function dropHeld(s: SimState, f: FighterState, c: CharacterDef): void {
  if (f.bomb > 0) {
    s.items.push({
      kind: ItemKind.Bomb,
      x: f.x,
      y: f.y - idiv(c.bodyH, 2),
      vx: 0,
      vy: 0,
      grounded: false,
      fuse: f.bomb,
      owner: -1,
      safe: 0,
    });
    f.bomb = 0;
  }
}

/** Items: drops, falling, fuses, thrown bombs and pickups. */
function updateItems(s: SimState, cfg: MatchConfig): void {
  if (cfg.items) {
    s.itemTimer--;
    if (s.itemTimer <= 0) {
      if (s.items.length < MAX_ITEMS) spawnItem(s, cfg);
      s.itemTimer = ITEM_EVERY + (nextRandom(s) % ITEM_EVERY_EXTRA);
    }
  }
  // Fighters holding a bomb: its fuse keeps burning.
  s.fighters.forEach((f, i) => {
    if (f.bomb > 0 && f.action !== Action.Dead && --f.bomb === 0) {
      explode(s, cfg, f.x, f.y - idiv(cfg.chars[i].bodyH, 2), i);
    }
  });
  const blast = cfg.stage.blast;
  const keep: Item[] = [];
  for (const it of s.items) {
    if (it.safe > 0) it.safe--;
    if (!it.grounded) {
      it.vy = Math.min(ITEM_MAX_FALL, it.vy + ITEM_GRAVITY);
      const prevY = it.y;
      it.x += it.vx;
      it.y += it.vy;
      if (it.vy >= 0) {
        let top: number | null = null;
        for (const b of cfg.stage.solids) {
          if (prevY <= b.top && it.y >= b.top && it.x > b.left && it.x < b.right && (top === null || b.top < top)) top = b.top;
        }
        for (const p of cfg.stage.platforms) {
          if (prevY <= p.y && it.y >= p.y && it.x >= p.x1 && it.x <= p.x2 && (top === null || p.y < top)) top = p.y;
        }
        if (top !== null) {
          it.y = top;
          it.vx = 0;
          it.vy = 0;
          it.grounded = true;
        }
      }
    }
    if (it.x < blast.left || it.x > blast.right || it.y > blast.bottom) continue;
    if (it.kind === ItemKind.Bomb) {
      it.fuse--;
      let boom = it.fuse <= 0;
      // A thrown bomb goes off when it touches someone.
      if (!boom && it.owner >= 0 && !it.grounded) {
        const box = itemBox(it);
        boom = s.fighters.some(
          (f, i) => canBeHit(f) && !(i === it.owner && it.safe > 0) && overlaps(box, hurtbox(f, cfg.chars[i])),
        );
      }
      if (boom) {
        explode(s, cfg, it.x, it.y - idiv(ITEM_SIZE, 2), it.owner);
        continue;
      }
    }
    // Pick up: walk into an item lying on the ground with empty hands.
    if (it.grounded) {
      const box = itemBox(it);
      const taker = s.fighters.findIndex(
        (f, i) =>
          f.action === Action.Free &&
          f.grounded &&
          f.bat === 0 &&
          f.bomb === 0 &&
          overlaps(box, hurtbox(f, cfg.chars[i])),
      );
      if (taker >= 0) {
        const f = s.fighters[taker];
        if (it.kind === ItemKind.Food) f.damage = Math.max(0, f.damage - FOOD_HEAL);
        else if (it.kind === ItemKind.Bat) f.bat = BAT_SWINGS;
        else f.bomb = Math.max(1, it.fuse);
        emit('item', taker, it.x, it.y, it.kind);
        continue;
      }
    }
    keep.push(it);
  }
  s.items = keep;
}

// ------------------------------------------------------------------ step

/**
 * Advance the fight by one tick.
 * @param inputs one button mask per player
 * @param events if given, what happened this tick is added to it
 */
export function step(
  s: SimState,
  inputs: readonly number[],
  cfg: MatchConfig,
  events?: SimEvent[],
): void {
  if (s.winner !== Winner.None) return;
  s.tick++;
  if (s.superFreeze > 0 || s.hitstop > 0) {
    // Frozen after a hit or for a super. Buttons pressed now still count
    // when it ends.
    for (let i = 0; i < s.fighters.length; i++) {
      const f = s.fighters[i];
      f.buffered |= (inputs[i] ?? 0) & ~f.prevButtons & (Btn.Attack | Btn.Special);
    }
    if (s.superFreeze > 0) {
      s.superFreeze--;
      // Stun keeps running out during a super freeze, so the freeze itself
      // never gives a free hit.
      for (const f of s.fighters) {
        if (f.action === Action.Hitstun && --f.timer <= 0) f.action = Action.Free;
      }
    } else {
      s.hitstop--;
    }
    return;
  }
  sink = events ?? null;
  const n = s.fighters.length;
  for (let i = 0; i < n; i++) control(s, i, inputs[i] ?? 0, cfg);
  for (let i = 0; i < n; i++) physics(s.fighters[i], cfg.chars[i], cfg.stage, inputs[i] ?? 0, i);
  catchLedges(s, cfg, inputs);
  separate(s, cfg);
  moveProjectiles(s, cfg);
  updateItems(s, cfg);
  resolveHits(s, cfg);
  checkKnockouts(s, cfg);
  for (let i = 0; i < n; i++) s.fighters[i].prevButtons = inputs[i] ?? 0;
  sink = null;
}
