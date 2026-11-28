// The fight simulation. `step` advances a fight by one tick (1/60 second).
//
// Rules for this file: whole numbers only, no randomness, no clock, no
// browser code. The same state and inputs must always give the same result.

import { getMove, moveLength, type CharacterDef, type MoveDef } from './character';
import { approach, idiv } from './fixed';
import { axis, Btn } from './input';
import type { StageDef } from './stage';
import {
  Action,
  MoveSlot,
  Winner,
  type FighterState,
  type Rect,
  type SimEvent,
  type SimState,
} from './types';

export interface MatchConfig {
  stage: StageDef;
  /** One character per player. */
  chars: CharacterDef[];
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
    winner: Winner.None,
    fighters: cfg.chars.map((c, i) => {
      const spawn = cfg.stage.spawns[i];
      return newFighter(spawn.x, spawn.y, startFacing(i), c.airJumps);
    }),
    projectiles: [],
  };
}

export function cloneState(s: SimState): SimState {
  return {
    tick: s.tick,
    hitstop: s.hitstop,
    winner: s.winner,
    fighters: s.fighters.map((f) => ({ ...f })),
    projectiles: s.projectiles.map((p) => ({ ...p })),
  };
}

/** A 32-bit fingerprint of the whole state. Equal states give equal hashes. */
export function hashState(s: SimState): number {
  let h = 0x811c9dc5;
  const add = (n: number) => {
    h = Math.imul(h ^ (n | 0), 0x01000193);
  };
  add(s.tick);
  add(s.hitstop);
  add(s.winner);
  for (const f of s.fighters) {
    add(f.x);
    add(f.y);
    add(f.vx);
    add(f.vy);
    add(f.facing);
    add(f.grounded ? 1 : 0);
    add(f.airJumps);
    add(f.jumping ? 1 : 0);
    add(f.fastFall ? 1 : 0);
    add(f.specialUsed ? 1 : 0);
    add(f.action);
    add(f.move);
    add(f.moveFrame);
    add(f.hitMask);
    add(f.timer);
    add(f.damage);
    add(f.stocks);
    add(f.combo);
    add(f.comboTimer);
    add(f.invuln);
    add(f.shield);
    add(f.outTick);
    add(f.prevButtons);
  }
  add(s.projectiles.length);
  for (const p of s.projectiles) {
    add(p.owner);
    add(p.x);
    add(p.y);
    add(p.vx);
    add(p.life);
  }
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
}

function startMove(f: FighterState, slot: number, index: number): void {
  f.action = Action.Attack;
  f.move = slot;
  f.moveFrame = 0;
  f.hitMask = 0;
  emit('swing', index, f.x, f.y);
}

function startGrab(f: FighterState, index: number): void {
  f.action = Action.Grab;
  f.move = MoveSlot.None;
  f.moveFrame = 0;
  f.hitMask = 0;
  emit('swing', index, f.x, f.y);
}

function isDashing(f: FighterState, c: CharacterDef): boolean {
  return (
    f.action === Action.Attack &&
    f.move === MoveSlot.Special &&
    c.special.kind === 'dash' &&
    isActive(c.special, f.moveFrame)
  );
}

/** True while a leap special is carrying the fighter upward. */
function isLeaping(f: FighterState, c: CharacterDef): boolean {
  return (
    f.action === Action.Attack &&
    f.move === MoveSlot.Special &&
    c.special.kind === 'leap' &&
    isActive(c.special, f.moveFrame)
  );
}

function tryStartMove(
  f: FighterState,
  c: CharacterDef,
  input: number,
  pressed: number,
  index: number,
): void {
  const dir = axis(input);
  if (pressed & Btn.Special && !f.specialUsed) {
    if (dir !== 0) f.facing = dir;
    // A leap takes the fighter into the air, so it always uses up the special.
    if (!f.grounded || c.special.kind === 'leap') f.specialUsed = true;
    startMove(f, MoveSlot.Special, index);
  } else if (pressed & Btn.Attack) {
    if (dir !== 0) f.facing = dir;
    if (input & Btn.Up) startMove(f, MoveSlot.Up, index);
    else if (!f.grounded) startMove(f, MoveSlot.Air, index);
    else if (dir !== 0) startMove(f, MoveSlot.Side, index);
    else startMove(f, MoveSlot.Neutral, index);
  }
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

function attackControl(s: SimState, index: number, c: CharacterDef, input: number): void {
  const f = s.fighters[index];
  if (isDashing(f, c) && c.special.kind === 'dash') {
    f.vx = f.facing * c.special.speed;
    f.vy = 0;
  } else if (isLeaping(f, c) && c.special.kind === 'leap') {
    // Up fast, forward a little.
    f.vx = f.facing * idiv(c.special.speed, 3);
    f.vy = -c.special.speed;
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
  const canShoot = !s.projectiles.some((p) => p.owner === index);
  if (
    canShoot &&
    f.move === MoveSlot.Special &&
    sp.kind === 'projectile' &&
    f.moveFrame === sp.startup
  ) {
    const x = f.x + f.facing * idiv(c.bodyW + sp.size, 2);
    const y = f.y - idiv(c.bodyH * 6, 10);
    s.projectiles.push({ owner: index, x, y, vx: f.facing * sp.speed, life: sp.life });
    emit('shoot', index, x, y);
  }
}

function respawn(f: FighterState, c: CharacterDef, stage: StageDef, index: number): void {
  const stocks = f.stocks;
  const fresh = newFighter(stage.spawns[index].x, stage.respawnY, startFacing(index), c.airJumps);
  Object.assign(f, fresh);
  f.stocks = stocks;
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

function control(s: SimState, index: number, input: number, cfg: MatchConfig): void {
  const f = s.fighters[index];
  const c = cfg.chars[index];
  const pressed = input & ~f.prevButtons;

  if (f.invuln > 0) f.invuln--;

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
  if (f.action === Action.Free) tryStartMove(f, c, input, pressed, index);
  if (f.action === Action.Free) freeControl(f, c, input, pressed, index);
  else attackControl(s, index, c, input);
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
  if (f.action === Action.Dead) return;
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
  const hits: { attacker: number; victim: number; hit: Hit; x: number; y: number; grab?: boolean }[] = [];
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
      hits.push({
        attacker: i,
        victim: j,
        // The middle of where the two boxes overlap.
        x: idiv(Math.max(box.left, target.left) + Math.min(box.right, target.right), 2),
        y: idiv(Math.max(box.top, target.top) + Math.min(box.bottom, target.bottom), 2),
        hit: {
          damage: m.damage,
          kbBase: m.kbBase,
          kbGrowth: m.kbGrowth,
          dirX: m.dirX * a.facing,
          dirY: m.dirY,
          powerMult: ac.powerMult,
        },
      });
    }
  }

  // Shots: each hits the first fighter it touches, then is gone.
  for (const p of s.projectiles) {
    const sp = cfg.chars[p.owner].special;
    if (sp.kind !== 'projectile') continue;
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
          powerMult: cfg.chars[p.owner].powerMult,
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
      const dealt = v.damage - before;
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
  if (s.hitstop > 0) {
    // Frozen after a hit. Buttons pressed now still count when it ends.
    s.hitstop--;
    return;
  }
  sink = events ?? null;
  const n = s.fighters.length;
  for (let i = 0; i < n; i++) control(s, i, inputs[i] ?? 0, cfg);
  for (let i = 0; i < n; i++) physics(s.fighters[i], cfg.chars[i], cfg.stage, inputs[i] ?? 0, i);
  separate(s, cfg);
  moveProjectiles(s, cfg);
  resolveHits(s, cfg);
  checkKnockouts(s, cfg);
  for (let i = 0; i < n; i++) s.fighters[i].prevButtons = inputs[i] ?? 0;
  sink = null;
}
