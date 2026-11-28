// Reads a character.json and turns its stats into the real numbers the
// simulation uses. A character file is data only: nothing in it is ever run
// as code, and every value is checked against a fixed range.
//
// This file checks that each value is allowed on its own. Whether the whole
// character is fair (the move budget) is checked in src/balance/.

import { FP, idiv, isqrt } from './fixed';
import { MoveSlot } from './types';

/** Stat points every character may spend. */
export const BUDGET = 100;

export const STAT_NAMES = ['speed', 'power', 'weight', 'jump', 'reach', 'size'] as const;
export type StatName = (typeof STAT_NAMES)[number];
export type Stats = Record<StatName, number>;

/**
 * The most points one stat may hold. Size stops at 24 (a body 30 pixels
 * tall), because a smaller body would slip under ordinary attacks.
 */
export const STAT_MAX: Stats = { speed: 40, power: 40, weight: 40, jump: 40, reach: 40, size: 24 };

/**
 * The parts a character's picture is built from. The look is only for
 * drawing: it never changes how a character fights.
 */
export const LOOK_OPTIONS = {
  skin: ['light', 'tan', 'brown', 'dark', 'green', 'blue', 'pink'],
  hair: ['none', 'short', 'afro', 'mohawk', 'long', 'ponytail', 'spiky', 'bun'],
  hairColor: ['black', 'brown', 'blonde', 'red', 'white', 'pink', 'teal', 'purple'],
  face: ['plain', 'shades', 'visor', 'eyepatch', 'mask', 'beard', 'mustache', 'angry'],
  headwear: [
    'none',
    'cap',
    'beanie',
    'headphones',
    'bandana',
    'hat',
    'bucket',
    'cone',
    'ears',
    'antenna',
    'tv',
    'crown',
  ],
  outfit: ['tee', 'jacket', 'hoodie', 'tank', 'overalls', 'armor', 'tracksuit', 'suit'],
} as const;
export type LookPart = keyof typeof LOOK_OPTIONS;
export type Look = { [K in LookPart]: (typeof LOOK_OPTIONS)[K][number] };
const LOOK_PARTS = Object.keys(LOOK_OPTIONS) as LookPart[];

/** A fighter with at least this much jump gets a second jump in the air. */
export const TRIPLE_JUMP_AT = 24;

export const MOVE_NAMES = ['neutral', 'side', 'up', 'air'] as const;
export type MoveName = (typeof MOVE_NAMES)[number];

/**
 * How an attack looks. This is only a picture: it never changes what the
 * move does. Without one, the game picks a style from the hitbox.
 */
export const ATTACK_STYLES = ['punch', 'uppercut', 'kick', 'swing', 'headbutt', 'spin', 'slam'] as const;
export type AttackStyle = (typeof ATTACK_STYLES)[number];

/** A move exactly as the author wrote it, after range checks. */
export interface MoveSpec {
  /** Optional: how the attack looks. */
  style?: AttackStyle;
  /** Percent. */
  damage: number;
  /** Tenths of a pixel per tick at 0% damage. */
  knockback: number;
  /** Extra tenths of a pixel per tick, per 100% damage on the victim. */
  growth: number;
  /** [forward, up]. */
  angle: [number, number];
  /** Pixels. x is forward from the body centre, y is up from the feet. */
  hitbox: { x: number; y: number; w: number; h: number };
  startup: number;
  active: number;
  recovery: number;
}

export type SpecialSpec =
  | (MoveSpec & { template: 'dash'; speed: number })
  | (MoveSpec & { template: 'leap'; speed: number })
  | (MoveSpec & { template: 'projectile'; speed: number; size: number; life: number });

/** A box in units. x is forward from the body centre, y is up from the feet. */
export interface Hitbox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MoveDef {
  /** Tenths of a percent. */
  damage: number;
  /** Knockback speed in units per tick at 0% damage. */
  kbBase: number;
  /** Extra knockback speed per 100% damage on the victim. */
  kbGrowth: number;
  /** Launch direction, length about 100. dirX is forward, dirY is down. */
  dirX: number;
  dirY: number;
  hit: Hitbox;
  startup: number;
  active: number;
  recovery: number;
}

export type SpecialDef =
  | (MoveDef & { kind: 'dash'; speed: number })
  | (MoveDef & { kind: 'leap'; speed: number })
  | (MoveDef & { kind: 'projectile'; speed: number; size: number; life: number });

export interface CharacterDef {
  name: string;
  author: string;
  colors: { body: string; trim: string };
  look: Look;
  /** A number made from the name. It picks the small details of the picture. */
  lookSeed: number;
  stats: Stats;
  bodyW: number;
  bodyH: number;
  runSpeed: number;
  airSpeed: number;
  groundAccel: number;
  airAccel: number;
  jumpVel: number;
  airJumpVel: number;
  /** Extra jumps in the air: one, or two for a fighter with a lot of jump. */
  airJumps: number;
  gravity: number;
  maxFall: number;
  /** Knockback is divided by this. 100 is average. */
  weight: number;
  /** Damage and knockback dealt, in percent. */
  powerMult: number;
  moves: Record<MoveName, MoveDef>;
  special: SpecialDef;
  /** The authored numbers, kept for the balance checks. */
  spec: { moves: Record<MoveName, MoveSpec>; special: SpecialSpec };
}

/** Thrown when a character file breaks a rule. The message is for players. */
export class CharacterError extends Error {}

type Obj = Record<string, unknown>;

function asObj(value: unknown, where: string): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new CharacterError(`${where} must be an object`);
  }
  return value as Obj;
}

function int(o: Obj, key: string, min: number, max: number, where: string): number {
  const v = o[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new CharacterError(`${where}.${key} must be a whole number from ${min} to ${max}`);
  }
  return v;
}

function text(o: Obj, key: string, maxLength: number, where: string): string {
  const v = o[key];
  if (typeof v !== 'string' || v.length === 0 || v.length > maxLength) {
    throw new CharacterError(`${where}.${key} must be text, 1 to ${maxLength} letters long`);
  }
  return v;
}

function color(o: Obj, key: string, where: string): string {
  const v = o[key];
  if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) {
    throw new CharacterError(`${where}.${key} must be a colour like #ff8800`);
  }
  return v;
}

/** A repeatable number from a piece of text. */
function hashText(value: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * Read the look. Any part that is left out is picked from the character's
 * name, so the same name always gets the same picture.
 */
function readLook(raw: unknown, seed: number): Look {
  const look = {} as Record<LookPart, string>;
  const o = raw === undefined ? {} : asObj(raw, 'look');
  let n = seed;
  for (const part of LOOK_PARTS) {
    const options: readonly string[] = LOOK_OPTIONS[part];
    const fromName = options[n % options.length];
    n = Math.floor(n / options.length);
    const value = o[part];
    if (value === undefined) {
      look[part] = fromName;
    } else if (typeof value !== 'string' || !options.includes(value)) {
      throw new CharacterError(`look.${part} must be one of: ${options.join(', ')}`);
    } else {
      look[part] = value;
    }
  }
  return look as Look;
}

/** Tenths of a pixel per tick, converted to units per tick. */
function tenths(value: number): number {
  return idiv(value * FP, 10);
}

/** Read and range-check a move. A projectile has no hitbox or active frames of its own. */
function readMoveSpec(o: Obj, where: string, melee: boolean): MoveSpec {
  const angle = o.angle;
  if (!Array.isArray(angle) || angle.length !== 2) {
    throw new CharacterError(`${where}.angle must be two numbers: [forward, up]`);
  }
  const pair = { forward: angle[0], up: angle[1] } as Obj;
  const forward = int(pair, 'forward', -100, 100, `${where}.angle`);
  const up = int(pair, 'up', -100, 100, `${where}.angle`);
  if (forward === 0 && up === 0) throw new CharacterError(`${where}.angle cannot be [0, 0]`);

  let hitbox = { x: 0, y: 0, w: 0, h: 0 };
  if (melee) {
    const box = asObj(o.hitbox, `${where}.hitbox`);
    hitbox = {
      x: int(box, 'x', -40, 36, `${where}.hitbox`),
      y: int(box, 'y', -10, 80, `${where}.hitbox`),
      w: int(box, 'w', 4, 80, `${where}.hitbox`),
      h: int(box, 'h', 4, 80, `${where}.hitbox`),
    };
  }
  let style: AttackStyle | undefined;
  if (o.style !== undefined) {
    if (typeof o.style !== 'string' || !(ATTACK_STYLES as readonly string[]).includes(o.style)) {
      throw new CharacterError(`${where}.style must be one of: ${ATTACK_STYLES.join(', ')}`);
    }
    style = o.style as AttackStyle;
  }
  return {
    ...(style ? { style } : {}),
    damage: int(o, 'damage', 1, 30, where),
    knockback: int(o, 'knockback', 0, 80, where),
    growth: int(o, 'growth', 0, 150, where),
    angle: [forward, up],
    hitbox,
    startup: int(o, 'startup', 1, 40, where),
    active: melee ? int(o, 'active', 1, 20, where) : 1,
    recovery: int(o, 'recovery', 1, 60, where),
  };
}

function readSpecialSpec(raw: unknown): SpecialSpec {
  const where = 'special';
  const o = asObj(raw, where);
  if (o.template === 'dash' || o.template === 'leap') {
    return {
      ...readMoveSpec(o, where, true),
      template: o.template,
      speed: int(o, 'speed', 10, 90, where),
    };
  }
  if (o.template === 'projectile') {
    return {
      ...readMoveSpec(o, where, false),
      template: 'projectile',
      speed: int(o, 'speed', 10, 90, where),
      size: int(o, 'size', 4, 24, where),
      life: int(o, 'life', 10, 120, where),
    };
  }
  throw new CharacterError(`${where}.template must be "dash", "leap" or "projectile"`);
}

/** Turn authored numbers into the units the simulation uses. */
function buildMove(spec: MoveSpec, reachMult: number): MoveDef {
  const [forward, up] = spec.angle;
  const length = isqrt(forward * forward + up * up);
  const scale = (pixels: number) => idiv(pixels * FP * reachMult, 100);
  return {
    damage: spec.damage * 10,
    kbBase: tenths(spec.knockback),
    kbGrowth: tenths(spec.growth),
    dirX: idiv(forward * 100, length),
    dirY: -idiv(up * 100, length),
    hit: {
      x: scale(spec.hitbox.x),
      y: scale(spec.hitbox.y),
      w: scale(spec.hitbox.w),
      h: scale(spec.hitbox.h),
    },
    startup: spec.startup,
    active: spec.active,
    recovery: spec.recovery,
  };
}

function buildSpecial(spec: SpecialSpec, reachMult: number): SpecialDef {
  const move = buildMove(spec, reachMult);
  if (spec.template === 'dash' || spec.template === 'leap') {
    return { ...move, kind: spec.template, speed: tenths(spec.speed) };
  }
  return {
    ...move,
    kind: 'projectile',
    speed: tenths(spec.speed),
    size: spec.size * FP,
    life: spec.life,
  };
}

/** Check a character file and build the character. Throws CharacterError. */
export function loadCharacter(raw: unknown): CharacterDef {
  const o = asObj(raw, 'character');
  if (o.format !== 1) throw new CharacterError('character.format must be 1');

  const statsRaw = asObj(o.stats, 'stats');
  const stats = {} as Stats;
  let total = 0;
  for (const name of STAT_NAMES) {
    stats[name] = int(statsRaw, name, 0, STAT_MAX[name], 'stats');
    total += stats[name];
  }
  if (total > BUDGET) {
    throw new CharacterError(`stats add up to ${total}, but the budget is ${BUDGET}`);
  }

  const colors = asObj(o.colors, 'colors');
  const movesRaw = asObj(o.moves, 'moves');
  // How much one point of each stat gives was tuned with "npm run stat-probe",
  // so that 12 extra points in any one stat win about as often as any other.
  const reachMult = 83 + idiv(stats.reach * 11, 10);

  const moveSpecs = {} as Record<MoveName, MoveSpec>;
  const moves = {} as Record<MoveName, MoveDef>;
  for (const name of MOVE_NAMES) {
    const where = `moves.${name}`;
    moveSpecs[name] = readMoveSpec(asObj(movesRaw[name], where), where, true);
    moves[name] = buildMove(moveSpecs[name], reachMult);
  }
  const specialSpec = readSpecialSpec(o.special);

  const runSpeed = 316 + stats.speed * 22;
  // Heavy fighters fall only a little faster. Testing showed that falling
  // fast is a help, not a price, so weight must not give much of it.
  const gravity = 124 + idiv(stats.weight, 2);
  const jumpVel = 1815 + stats.jump * 45;
  // A smaller body costs size points. Width is kept even so it has a centre.
  const bodyHeightPx = 54 - stats.size;
  const bodyWidthPx = idiv(30 - idiv(stats.size, 2), 2) * 2;

  const name = text(o, 'name', 24, 'character');
  const lookSeed = hashText(name);

  return {
    name,
    author: text(o, 'author', 40, 'character'),
    colors: { body: color(colors, 'body', 'colors'), trim: color(colors, 'trim', 'colors') },
    look: readLook(o.look, lookSeed),
    lookSeed,
    stats,
    bodyW: bodyWidthPx * FP,
    bodyH: bodyHeightPx * FP,
    runSpeed,
    // Jump also buys control in the air, which is what gets a fighter home.
    airSpeed: idiv(runSpeed * (60 + idiv(stats.jump * 3, 2)), 100),
    groundAccel: idiv(runSpeed, 5),
    airAccel: idiv(runSpeed, 12),
    jumpVel,
    airJumpVel: idiv(jumpVel * 9, 10),
    airJumps: stats.jump >= TRIPLE_JUMP_AT ? 2 : 1,
    gravity,
    maxFall: gravity * 14,
    weight: 84 + idiv(stats.weight * 11, 10),
    powerMult: 86 + idiv(stats.power * 2, 3),
    moves,
    special: buildSpecial(specialSpec, reachMult),
    spec: { moves: moveSpecs, special: specialSpec },
  };
}

/** Turn a character back into the plain file form, to save it or send it. */
export function toRaw(c: CharacterDef): Record<string, unknown> {
  return {
    format: 1,
    name: c.name,
    author: c.author,
    colors: { ...c.colors },
    look: { ...c.look },
    stats: { ...c.stats },
    moves: structuredClone(c.spec.moves),
    special: structuredClone(c.spec.special),
  };
}

/** The move in a slot, or null for MoveSlot.None. */
export function getMove(c: CharacterDef, slot: number): MoveDef | null {
  switch (slot) {
    case MoveSlot.Neutral:
      return c.moves.neutral;
    case MoveSlot.Side:
      return c.moves.side;
    case MoveSlot.Up:
      return c.moves.up;
    case MoveSlot.Air:
      return c.moves.air;
    case MoveSlot.Special:
      return c.special;
    default:
      return null;
  }
}

/** How many ticks a move lasts from start to finish. */
export function moveLength(m: MoveDef): number {
  return m.startup + m.active + m.recovery;
}
