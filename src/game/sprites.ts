// Draws fighters as pixel art people: a head with a face and hair, a body in
// an outfit, and arms and legs that bend at the elbow and knee. Every
// character is built from the same kit of parts, so they all share one look,
// and the attack poses follow the real hitboxes, so what you see is what can
// hit you. Junk shows up as costume pieces: bucket helmets, traffic cones,
// TV heads, patches and odd shoes.
//
// Coordinates inside this file are "local": x is forward (the way the
// fighter faces), y is up, and (0, 0) is the middle of the feet.

import { getMove, type AttackStyle, type CharacterDef, type MoveDef, type MoveSpec } from '../sim/character';
import { toPx } from '../sim/fixed';
import { Action, MoveSlot, type FighterState } from '../sim/types';

type Ctx = CanvasRenderingContext2D;

const OUTLINE = '#1a1423';
const METAL = '#9aa5b1';
const METAL_LIGHT = '#d5dde5';
const METAL_DARK = '#5c6670';
const SCREEN = '#16222e';
const GLOW = '#7df9ff';
const WHITE = '#f8f9fa';

const SKIN: Record<string, string> = {
  light: '#f6c9a0',
  tan: '#e0a070',
  brown: '#b06f45',
  dark: '#7a4a2e',
  green: '#7bc96f',
  blue: '#6fa8dc',
  pink: '#f29ac0',
};

const HAIR: Record<string, string> = {
  black: '#23202b',
  brown: '#5a3825',
  blonde: '#f2d16b',
  red: '#c8452c',
  white: '#e9ecef',
  pink: '#ff5d8f',
  teal: '#20c9b0',
  purple: '#8d5bd6',
};

const PANTS = ['#34446b', '#3b3b4f', '#5c4033', '#2f5d50', '#6b2f4f'];

// ---------------------------------------------------------------- colours

/** Mix a colour toward white (amount above 0) or black (amount below 0). */
function shade(hex: string, amount: number): string {
  const target = amount > 0 ? 255 : 0;
  const t = Math.abs(amount);
  let out = '#';
  for (let i = 1; i < 7; i += 2) {
    const v = parseInt(hex.slice(i, i + 2), 16);
    out += Math.round(v + (target - v) * t)
      .toString(16)
      .padStart(2, '0');
  }
  return out;
}

interface Palette {
  body: string;
  bodyLight: string;
  bodyDark: string;
  trim: string;
  trimLight: string;
  trimDark: string;
  skin: string;
  skinLight: string;
  skinDark: string;
  hair: string;
  hairLight: string;
  pants: string;
  pantsDark: string;
}

const palettes = new WeakMap<CharacterDef, Palette>();

function paletteOf(c: CharacterDef): Palette {
  let p = palettes.get(c);
  if (!p) {
    const skin = SKIN[c.look.skin];
    const hair = HAIR[c.look.hairColor];
    let pants = PANTS[(c.lookSeed >>> 3) % PANTS.length];
    if (c.look.outfit === 'overalls' || c.look.outfit === 'tracksuit') pants = c.colors.body;
    if (c.look.outfit === 'suit') pants = shade(c.colors.body, -0.15);
    if (c.look.outfit === 'armor') pants = METAL_DARK;
    p = {
      body: c.colors.body,
      bodyLight: shade(c.colors.body, 0.35),
      bodyDark: shade(c.colors.body, -0.3),
      trim: c.colors.trim,
      trimLight: shade(c.colors.trim, 0.45),
      trimDark: shade(c.colors.trim, -0.3),
      skin,
      skinLight: shade(skin, 0.3),
      skinDark: shade(skin, -0.25),
      hair,
      hairLight: shade(hair, 0.3),
      pants,
      pantsDark: shade(pants, -0.3),
    };
    palettes.set(c, p);
  }
  return p;
}

// --------------------------------------------------------------- geometry

interface Geometry {
  headW: number;
  headH: number;
  torsoW: number;
  torsoH: number;
  legH: number;
  legW: number;
  armLen: number;
  /** Heights of the hips, the shoulders and the chin above the feet. */
  hipY: number;
  shoulderY: number;
  chinY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Fit a person inside the character's real body size. */
function geometryOf(c: CharacterDef): Geometry {
  const w = toPx(c.bodyW);
  const h = toPx(c.bodyH);
  // Close to real proportions: a head about a quarter of the height, and
  // legs about two fifths. (Real people have smaller heads still, but at
  // this size a face needs the room.)
  const headH = clamp(Math.round(h * 0.25), 8, 13);
  const legH = Math.round(h * 0.4);
  const torsoH = h - headH - legH;
  const torsoW = clamp(w - 9, 7, 16);
  return {
    headH,
    headW: clamp(headH + 1, 9, w - 2),
    torsoW,
    torsoH,
    legH,
    legW: Math.max(3, Math.round(torsoW * 0.4)),
    armLen: clamp(Math.round(torsoH * 0.95) + 1, 8, 18),
    hipY: legH,
    shoulderY: legH + torsoH - 2,
    chinY: legH + torsoH,
  };
}

// ------------------------------------------------------------------ poses

interface Leg {
  /** How far the foot is from its resting spot, forward and up. */
  dx: number;
  lift: number;
}

/**
 * Everything that sets how a fighter stands in one moment. All numbers may
 * have fractions: picture-based fighters are drawn between pixels, and the
 * kit drawing rounds them.
 */
export interface Pose {
  /** Body sinks by this many pixels (breathing, crouching). */
  bob: number;
  /** Head and shoulders shift forward by this many pixels. */
  lean: number;
  /** The back leg, then the front leg. */
  legs: [Leg, Leg];
  /** Where the hands are, and how big the front fist is. */
  front: { x: number; y: number; size: number };
  back: { x: number; y: number };
  /** Where the front foot strikes, when the attack is a kick. */
  kick: { x: number; y: number } | null;
  hurt: boolean;
  /** Eyes closed for a moment, and mouth open in a shout. */
  blink: boolean;
  shout: boolean;
  /** Speed lines behind the fighter. */
  streaks: boolean;
  /** The current tick, for parts that move on their own. */
  tick: number;
  /** Upper body tipped forward around the hips, in radians. */
  tilt: number;
  /** Extra tip of the head, in radians. Positive nods forward. */
  headTilt: number;
  /** Shoulders twisted toward the front (positive) or away from it (negative), -1 to 1. */
  turn: number;
  /** Height scale for squash (below 1) and stretch (above 1). */
  squash: number;
  /** Whole-body roll in radians, for tumbling, rolling and spin attacks. */
  spin: number;
  /** Sideways shake in pixels, while frozen by a hit. */
  shake: number;
}

const TAU = Math.PI * 2;

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Fast at the start, gentle at the end. */
function easeOut(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

/** Gentle at both ends. */
function easeInOut(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/** The pose of a fighter standing ready, for menus and between moves. */
export function idlePose(c: CharacterDef, tick: number): Pose {
  const g = geometryOf(c);
  // Breathing, a slow funky groove in the shoulders, and a weight shift.
  const breath = (1 - Math.cos((tick / 80) * TAU)) / 2;
  const groove = Math.sin((tick / 64) * TAU);
  const sway = Math.sin((tick / 150) * TAU);
  return {
    bob: breath * 1.2,
    lean: 0.7 + groove * 0.9,
    // Feet apart, like someone ready to fight.
    legs: [
      { dx: -2.5 + sway * 0.7, lift: 0 },
      { dx: 2.5 + sway * 0.7, lift: 0 },
    ],
    // Fists up: the front one out at chest height, the back one by the ribs.
    front: {
      x: g.torsoW / 2 + 4 + groove * 0.7,
      y: g.hipY + g.torsoH * 0.6 + breath * 0.8,
      size: 3,
    },
    back: { x: -g.torsoW / 2 - 2 + groove * 0.5, y: g.hipY + 2 + breath * 0.6 },
    kick: null,
    hurt: false,
    // A quick blink every three seconds or so.
    blink: tick % 190 < 6,
    shout: false,
    streaks: false,
    tick,
    tilt: 0.05 + groove * 0.035,
    headTilt: Math.sin((tick / 64) * TAU + 0.9) * 0.06,
    turn: groove * 0.1,
    squash: 1 + (0.5 - breath) * 0.02,
    spin: 0,
    shake: 0,
  };
}

/** After the match: the winner dances, everyone else slumps. */
export function endPose(c: CharacterDef, tick: number, won: boolean): Pose {
  const g = geometryOf(c);
  const pose = idlePose(c, tick);
  const top = g.chinY + g.headH + 2;
  if (won) {
    const beat = Math.sin((tick / 14) * Math.PI);
    pose.bob = Math.abs(beat) * 2;
    pose.lean = beat * 1.5;
    pose.tilt = beat * 0.12;
    pose.headTilt = -beat * 0.18;
    pose.turn = beat * 0.4;
    pose.front = { x: g.torsoW / 2 + 1, y: top + 3 * beat, size: 4 };
    pose.back = { x: -g.torsoW / 2, y: top - 3 * beat };
    pose.legs = [
      { dx: -3, lift: Math.max(0, beat) * 3 },
      { dx: 3, lift: Math.max(0, -beat) * 3 },
    ];
    pose.shout = true;
  } else {
    pose.bob = 3;
    pose.lean = -0.5;
    pose.tilt = 0.4;
    pose.headTilt = 0.45;
    pose.turn = -0.2;
    pose.front = { x: g.torsoW / 2, y: g.hipY - 3, size: 3 };
    pose.back = { x: -g.torsoW / 2 + 1, y: g.hipY - 4 };
    pose.blink = true;
  }
  return pose;
}

/** True on the frames where the current attack can hit. */
export function isStriking(f: FighterState, c: CharacterDef): boolean {
  if (f.action !== Action.Attack) return false;
  const m = getMove(c, f.move);
  return !!m && f.moveFrame >= m.startup && f.moveFrame < m.startup + m.active;
}

/** The authored numbers of the move in a slot, for its look-only style. */
function specOf(c: CharacterDef, slot: number): MoveSpec | null {
  switch (slot) {
    case MoveSlot.Down:
      return c.spec.extra.down ?? c.spec.moves.neutral;
    case MoveSlot.Dash:
      return c.spec.extra.dash ?? c.spec.moves.side;
    case MoveSlot.AirUp:
      return c.spec.extra.airUp ?? c.spec.moves.up;
    case MoveSlot.AirDown:
      return c.spec.extra.airDown ?? c.spec.moves.air;
    case MoveSlot.Neutral:
      return c.spec.moves.neutral;
    case MoveSlot.Side:
      return c.spec.moves.side;
    case MoveSlot.Up:
      return c.spec.moves.up;
    case MoveSlot.Air:
      return c.spec.moves.air;
    case MoveSlot.Special:
      return c.spec.special;
    default:
      return null;
  }
}

type Style = AttackStyle | 'throw';

/** How an attack looks: the author's choice, or a guess from its hitbox. */
function styleOf(c: CharacterDef, slot: number, m: MoveDef, g: Geometry): Style {
  if (slot === MoveSlot.Bat) return 'swing';
  if (slot === MoveSlot.Toss) return 'throw';
  if (slot === MoveSlot.Super) {
    const kind = c.superMove.kind;
    return kind === 'rocket' ? 'uppercut' : kind === 'rush' ? 'headbutt' : 'throw';
  }
  if (m.hit.w === 0) return 'throw';
  const chosen = specOf(c, slot)?.style;
  if (chosen) return chosen;
  if (slot === MoveSlot.Special) return c.special.kind === 'leap' ? 'uppercut' : 'headbutt';
  const air = slot === MoveSlot.Air || slot === MoveSlot.AirUp || slot === MoveSlot.AirDown;
  const x = toPx(m.hit.x);
  const y = toPx(m.hit.y);
  const w = toPx(m.hit.w);
  const h = toPx(m.hit.h);
  if (air && Math.abs(x) < g.torsoW / 2 + 4 && w >= g.torsoW && slot !== MoveSlot.AirDown) return 'spin';
  if (slot === MoveSlot.AirDown && y < g.hipY) return 'kick';
  if (slot === MoveSlot.AirDown) return 'slam';
  if (y <= g.hipY + 3) return 'kick';
  if (y >= g.chinY - 1) return 'uppercut';
  if (w >= h * 1.6 && w >= 18) return 'swing';
  return 'punch';
}

/** The run: feet follow a loop set by how far the fighter has travelled, so they never slide. */
function runPose(pose: Pose, f: FighterState, c: CharacterDef, g: Geometry): void {
  const speed = Math.min(1, Math.abs(f.vx) / c.runSpeed);
  const reach = g.legH * 0.36;
  // One full loop (two steps) covers this many pixels.
  const stride = reach * TAU;
  const phase = ((f.x / 256) * f.facing * TAU) / stride;
  const lift = g.legH * 0.32;
  const foot = (p: number): Leg => {
    const s = Math.sin(p);
    return { dx: Math.cos(p) * reach * speed, lift: s < 0 ? -s * lift * speed : 0 };
  };
  const back = foot(phase + Math.PI);
  const front = foot(phase);
  pose.legs = [back, front];
  // The body is lowest when the legs are far apart, twice per loop.
  pose.bob = Math.abs(Math.cos(phase)) * 1.6 * speed;
  pose.lean = 1 + 2.5 * speed;
  pose.tilt = 0.06 + 0.16 * speed;
  pose.headTilt = -0.06 * speed;
  // Arms swing against the legs: the near arm goes with the far leg.
  const swing = Math.cos(phase + Math.PI) * 4 * speed;
  pose.front = { x: pose.front.x - 1 + swing, y: pose.front.y - 1 + Math.abs(swing) * 0.3, size: 3 };
  pose.back = { x: pose.back.x - swing, y: pose.back.y + Math.abs(swing) * 0.3 };
  pose.turn = Math.cos(phase) * 0.25 * speed;
}

/** Work out the pose from what the fighter is doing in the fight. */
export function poseOf(f: FighterState, c: CharacterDef, tick: number): Pose {
  const g = geometryOf(c);
  const pose = idlePose(c, tick);
  const rest = { ...pose.front };
  const restBack = { ...pose.back };

  if (f.action === Action.Hitstun) {
    // Knocked back: head thrown back, arms flung up, legs kicked forward.
    const hard = Math.min(1, Math.hypot(f.vx, f.vy) / 2400);
    pose.hurt = true;
    pose.bob = 0;
    pose.lean = -2.5 - hard;
    pose.tilt = -0.2 - 0.25 * hard;
    pose.headTilt = -0.4;
    pose.turn = -0.3;
    pose.legs = [
      { dx: 2, lift: 2 + hard * 2 },
      { dx: 5, lift: 3.5 + hard * 3 },
    ];
    pose.front = { x: rest.x - 3, y: g.shoulderY + 6 + hard * 3, size: 3 };
    pose.back = { x: restBack.x - 4, y: g.shoulderY + 5 + hard * 3 };
    return pose;
  }

  if (f.action === Action.Shield) {
    // Crouched behind both forearms.
    pose.bob = 2.5;
    pose.lean = 1;
    pose.tilt = 0.18;
    pose.headTilt = 0.15;
    pose.turn = -0.2;
    pose.legs = [
      { dx: -3.5, lift: 0 },
      { dx: 3.5, lift: 0 },
    ];
    pose.front = { x: g.torsoW / 2 + 2, y: g.shoulderY - 1, size: 4 };
    pose.back = { x: g.torsoW / 2 - 1, y: g.shoulderY - 5 };
    return pose;
  }

  if (f.action === Action.Grab) {
    // Both hands shoot forward to catch, then pull back.
    const frame = f.moveFrame;
    const reach = frame < 4 ? easeOut(frame / 4) * 0.3 : frame < 12 ? 1 : 1 - easeInOut((frame - 12) / 10);
    pose.bob = 1;
    pose.lean = mix(-1, 3.5, reach);
    pose.tilt = mix(-0.05, 0.25, reach);
    pose.turn = mix(-0.4, 0.5, reach);
    pose.front = { x: g.torsoW / 2 + mix(1, 12, reach), y: g.shoulderY - 2, size: 4 };
    pose.back = { x: g.torsoW / 2 + mix(-3, 9, reach), y: g.shoulderY - 5 };
    pose.legs = [
      { dx: -3.5, lift: 0 },
      { dx: mix(2, 5, reach), lift: 0 },
    ];
    return pose;
  }

  if (f.action === Action.Ledge) {
    // Hanging from the edge by both hands, legs dangling and kicking a little.
    const kick = Math.sin((tick / 18) * TAU);
    // The ledge is at three quarters of the body height: the hands hold it there.
    const top = toPx(c.bodyH) * 0.75 + 1;
    pose.bob = 0;
    pose.lean = 1.5;
    pose.tilt = 0.12;
    pose.headTilt = -0.15;
    pose.turn = 0.3;
    pose.front = { x: g.torsoW / 2 + 1, y: top + 1, size: 3 };
    pose.back = { x: g.torsoW / 2 - 2, y: top };
    pose.legs = [
      { dx: -1 + kick, lift: 1 },
      { dx: 1 - kick, lift: 2 },
    ];
    return pose;
  }

  if (f.action === Action.Dodge) {
    // Tucked into a ball, rolling the way it travels.
    const forward = f.vx * f.facing >= 0;
    const t = easeInOut(Math.min(1, f.moveFrame / 14));
    // Tucked for the roll, then standing back up for the last few ticks.
    const tuck = 1 - easeInOut((f.moveFrame - 14) / 7);
    pose.bob = 5 * tuck;
    pose.lean = (forward ? 3 : -3) * tuck;
    pose.tilt = 0.5 * tuck;
    pose.headTilt = 0.4 * tuck;
    pose.streaks = forward;
    pose.spin = (forward ? 1 : -1) * t * TAU;
    pose.legs = [
      { dx: 2, lift: 5 },
      { dx: -1, lift: 6 },
    ];
    pose.front = { x: rest.x - 4, y: g.hipY + 3, size: 3 };
    pose.back = { x: restBack.x + 3, y: g.hipY + 3 };
    return pose;
  }

  if (f.action === Action.Attack) {
    const m = getMove(c, f.move);
    if (!m) return pose;
    attackPose(pose, f, c, m, g, rest, restBack);
    return pose;
  }

  if (!f.grounded) {
    // In the air: tucked while rising, spread out while falling, with
    // everything in between, so the change is smooth.
    const rise = clamp(-f.vy / c.jumpVel, -1, 1);
    const up = Math.max(0, rise);
    const down = Math.max(0, -rise);
    const drift = clamp((f.vx * f.facing) / Math.max(1, c.airSpeed), -1, 1);
    pose.bob = 0;
    pose.lean = 1 + drift * 1.5;
    pose.tilt = 0.08 * drift - 0.1 * up + 0.05 * down;
    pose.headTilt = -0.12 * up + 0.1 * down;
    pose.legs = [
      { dx: mix(-3, -2, up) - down, lift: mix(2, 5, up) },
      { dx: mix(3, 3, up) + down, lift: mix(1.5, 7, up) },
    ];
    pose.front = { x: rest.x + 2 * down, y: g.shoulderY + mix(2, 5, up) + down, size: 3 };
    pose.back = { x: restBack.x - 2 - 2 * down, y: g.shoulderY + mix(2, 4, up) + down };
    pose.squash = 1 + 0.08 * up;
    return pose;
  }

  if (Math.abs(f.vx) > 64) runPose(pose, f, c, g);
  return pose;
}

/** Wind-up, strike and follow-through for one attack. */
function attackPose(
  pose: Pose,
  f: FighterState,
  c: CharacterDef,
  m: MoveDef,
  g: Geometry,
  rest: { x: number; y: number; size: number },
  restBack: { x: number; y: number },
): void {
  const style = styleOf(c, f.move, m, g);
  const thrown = style === 'throw';
  // The fist (or foot) goes to the middle of the hitbox, so the picture is honest.
  const target = thrown
    ? { x: g.torsoW / 2 + 11, y: g.shoulderY }
    : { x: toPx(m.hit.x), y: toPx(m.hit.y) };
  const fist = thrown ? 3 : clamp(Math.round(Math.min(toPx(m.hit.w), toPx(m.hit.h)) / 3), 4, 9);
  const frame = f.moveFrame;
  const airborne = !f.grounded;
  const windUp = frame < m.startup;
  const striking = !windUp && frame < m.startup + m.active;
  // 0 to 1 through the wind-up; 0 to 1 through the recovery.
  const coil = easeOut((frame + 1) / m.startup);
  const back = easeInOut((frame - m.startup - m.active + 1) / m.recovery);
  // A small overshoot on the first strike frames: the limb snaps out.
  const snap = striking ? Math.max(0, 1 - (frame - m.startup) / 3) : 0;

  pose.bob = airborne ? 0 : 1;
  pose.shout = striking;
  pose.streaks = striking && (f.move === MoveSlot.Special || f.move === MoveSlot.Super) && !thrown;

  // Where the striking hand starts from.
  let wound = { x: -4, y: g.shoulderY + 1 };
  if (style === 'uppercut') wound = { x: 0, y: g.hipY - 1 };
  if (style === 'slam') wound = { x: -2, y: g.chinY + g.headH + 2 };
  if (style === 'swing') wound = { x: -g.torsoW / 2 - 6, y: g.shoulderY + 3 };
  if (style === 'throw') wound = { x: -g.torsoW / 2 - 5, y: g.chinY + 4 };

  const hand = (from: { x: number; y: number }, to: { x: number; y: number }, t: number) => ({
    x: mix(from.x, to.x, t),
    y: mix(from.y, to.y, t),
  });
  // The strike direction, for the overshoot.
  const dirX = target.x - wound.x;
  const dirY = target.y - wound.y;
  const dirLen = Math.hypot(dirX, dirY) || 1;
  const over = Math.min(2, toPx(m.hit.w) / 4 || 2) * snap;
  const struck = { x: target.x + (dirX / dirLen) * over, y: target.y + (dirY / dirLen) * over };

  if (style === 'kick') {
    // Chamber the knee, snap the foot to the hitbox, then put it down.
    if (windUp) {
      pose.legs[1] = { dx: mix(pose.legs[1].dx, -1, coil), lift: mix(0, g.legH * 0.45, coil) };
      pose.tilt = mix(pose.tilt, -0.15, coil);
      pose.turn = mix(0, -0.4, coil);
      pose.lean = mix(pose.lean, -1, coil);
    } else if (striking) {
      pose.kick = struck;
      pose.tilt = target.y > g.hipY ? -0.3 : -0.12;
      pose.lean = -2;
      pose.turn = 0.5;
      pose.headTilt = -0.1;
    } else {
      pose.legs[1] = { dx: mix(target.x * 0.4, 2.5, back), lift: mix(g.legH * 0.4, 0, back) };
      pose.tilt = mix(-0.15, 0.05, back);
      pose.turn = mix(0.4, 0, back);
    }
    // Arms out for balance.
    pose.front = { x: mix(rest.x, rest.x - 1, coil), y: g.shoulderY + 3, size: 3 };
    pose.back = { x: restBack.x - 3, y: g.shoulderY + 4 };
  } else if (style === 'spin') {
    // Curl up and spin once through the active frames, limbs out.
    const turning = striking ? (frame - m.startup + 1) / m.active : windUp ? 0 : 1;
    pose.spin = easeInOut(turning) * TAU;
    pose.tilt = 0.3;
    pose.front = striking ? { ...target, size: fist } : { x: rest.x, y: g.shoulderY + 2, size: 3 };
    pose.back = striking ? { x: -target.x, y: target.y } : { x: restBack.x, y: g.shoulderY };
    pose.legs = [
      { dx: -4, lift: 5 },
      { dx: 4, lift: 4 },
    ];
  } else if (style === 'headbutt') {
    // Head first: a big lean into the hitbox, arms swept back.
    const reach = clamp(target.x - g.headW / 2, 2, 9);
    if (windUp) {
      pose.lean = mix(pose.lean, -2.5, coil);
      pose.tilt = mix(pose.tilt, -0.2, coil);
      pose.headTilt = -0.2 * coil;
      pose.bob = 1 + coil;
    } else if (striking) {
      pose.lean = reach + snap;
      pose.tilt = 0.45;
      pose.headTilt = 0.35;
      pose.bob = 2;
    } else {
      pose.lean = mix(reach, 1, back);
      pose.tilt = mix(0.4, 0.05, back);
      pose.headTilt = mix(0.3, 0, back);
    }
    const sweep = windUp ? coil * 0.3 : striking ? 1 : 1 - back;
    pose.front = { x: mix(rest.x, -g.torsoW / 2 - 3, sweep), y: mix(rest.y, g.hipY + 1, sweep), size: 4 };
    pose.back = { x: mix(restBack.x, -g.torsoW / 2 - 6, sweep), y: mix(restBack.y, g.hipY + 3, sweep) };
    pose.legs = [
      { dx: mix(-2.5, -6, sweep), lift: 0 },
      { dx: mix(2.5, 4, sweep), lift: 0 },
    ];
  } else {
    // Punches, uppercuts, slams, swings and throws: the arm does the work.
    if (windUp) {
      pose.front = { ...hand(rest, wound, coil), size: 3 };
      pose.turn = mix(pose.turn, style === 'swing' ? -1 : -0.7, coil);
      pose.tilt = mix(pose.tilt, style === 'uppercut' ? 0.2 : style === 'slam' ? -0.25 : -0.1, coil);
      pose.lean = mix(pose.lean, -1.5, coil);
      pose.bob = style === 'uppercut' ? 1 + 2 * coil : 1;
      pose.headTilt = style === 'slam' ? -0.15 * coil : 0.05 * coil;
    } else if (striking) {
      pose.front = { ...struck, size: fist };
      pose.turn = style === 'swing' ? 0.9 : 0.65;
      pose.lean = style === 'uppercut' ? 1.5 : 3.5;
      pose.tilt = style === 'uppercut' ? -0.12 : style === 'slam' ? 0.35 : 0.2;
      pose.headTilt = style === 'uppercut' ? -0.2 : 0.1;
      pose.bob = style === 'uppercut' ? -1 : 0;
    } else {
      pose.front = { ...hand(target, rest, back), size: mix(fist, 3, back) };
      pose.turn = mix(0.5, 0, back);
      pose.lean = mix(2.5, 0.7, back);
      pose.tilt = mix(0.15, 0.05, back);
      pose.headTilt = mix(0.05, 0, back);
    }
    if (style === 'swing') {
      // Both hands on the swing.
      pose.back = windUp
        ? { x: pose.front.x - 2, y: pose.front.y - 1 }
        : striking
          ? { x: target.x - 4, y: target.y - 1 }
          : hand({ x: target.x - 4, y: target.y }, restBack, back);
    } else {
      // The back arm pulls the other way for balance.
      const pull = windUp ? coil * 0.3 : striking ? 1 : 1 - back;
      pose.back = { x: mix(restBack.x, restBack.x - 4, pull), y: mix(restBack.y, g.shoulderY - 1, pull) };
    }
    // Step into a strike.
    const step = windUp ? -coil * 0.5 : striking ? 1 : 1 - back;
    pose.legs = [
      { dx: -2.5 - step * 1.5, lift: 0 },
      { dx: 2.5 + step * 2, lift: 0 },
    ];
  }

  if (airborne && style !== 'spin') {
    pose.legs[0] = { dx: -3, lift: 5 };
    if (style !== 'kick') pose.legs[1] = { dx: 1.5, lift: 3.5 };
  }
}

// ---------------------------------------------------------------- drawing

/** Draws pixel rectangles in local coordinates, mirrored when facing left. */
class Painter {
  constructor(
    private ctx: Ctx,
    private feetX: number,
    private feetY: number,
    private facing: number,
    private flash: boolean,
  ) {}

  /** A filled rectangle. (x, y) is its back bottom corner. */
  rect(x: number, y: number, w: number, h: number, color: string): void {
    x = Math.round(x);
    y = Math.round(y);
    if (w <= 0 || h <= 0) return;
    const sx = this.facing > 0 ? this.feetX + x : this.feetX - x - w;
    this.ctx.fillStyle = this.flash && color !== OUTLINE ? '#ffffff' : color;
    this.ctx.fillRect(sx, this.feetY - y - h, w, h);
  }

  /** Several rectangles drawn as one outlined shape, lit from above. */
  shape(rects: number[][], fill: string, light: string, dark: string): void {
    for (const [x, y, w, h] of rects) this.rect(x - 1, y - 1, w + 2, h + 2, OUTLINE);
    for (const [x, y, w, h] of rects) this.rect(x, y, w, h, fill);
    const top = rects[rects.length - 1];
    const bottom = rects[0];
    this.rect(top[0], top[1] + top[3] - 1, top[2], 1, light);
    this.rect(bottom[0], bottom[1], bottom[2], 1, dark);
  }

  box(x: number, y: number, w: number, h: number, fill: string, light: string, dark: string): void {
    this.shape([[x, y, w, h]], fill, light, dark);
  }

  /**
   * A bent limb: thick outlined lines through the given points. Each piece
   * can have its own colour (a sleeve, then a bare forearm).
   */
  chain(points: number[][], colors: string[], thick: number): void {
    const steps: number[][][] = [];
    for (let i = 0; i + 1 < points.length; i++) {
      const [x0, y0] = points[i];
      const [x1, y1] = points[i + 1];
      const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      const piece: number[][] = [];
      for (let k = 0; k <= n; k++) piece.push([mix(x0, x1, k / n), mix(y0, y1, k / n)]);
      steps.push(piece);
    }
    for (const piece of steps) {
      for (const [x, y] of piece) this.rect(x - 1, y - 1, thick + 2, thick + 2, OUTLINE);
    }
    steps.forEach((piece, i) => {
      for (const [x, y] of piece) this.rect(x, y, thick, thick, colors[i]);
    });
  }

  /** A thin line through the given points, with no outline. */
  line(points: number[][], color: string): void {
    for (let i = 0; i + 1 < points.length; i++) {
      const [x0, y0] = points[i];
      const [x1, y1] = points[i + 1];
      const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      for (let k = 0; k <= n; k++) this.rect(mix(x0, x1, k / n), mix(y0, y1, k / n), 1, 1, color);
    }
  }
}

/**
 * Where a joint (elbow or knee) sits between two ends of a limb.
 * @param bend 1 to bend forward (a knee), -1 to bend backward (an elbow)
 */
function joint(ax: number, ay: number, bx: number, by: number, length: number, bend: number): number[] {
  const dx = bx - ax;
  const dy = by - ay;
  const d = Math.hypot(dx, dy);
  const mid = [(ax + bx) / 2, (ay + by) / 2];
  // Stretched all the way (or further: these limbs are rubbery): no bend.
  if (d >= length || d < 0.01) return [mid[0], mid[1]];
  const off = Math.sqrt((length / 2) ** 2 - (d / 2) ** 2);
  let px = -dy / d;
  let py = dx / d;
  // Of the two ways to bend, pick the one that goes the right way, and down.
  if (bend * px - 0.3 * py < bend * -px + 0.3 * py) {
    px = -px;
    py = -py;
  }
  return [mid[0] + px * off, mid[1] + py * off];
}

function drawLeg(
  p: Painter,
  g: Geometry,
  hipX: number,
  foot: number[],
  pants: string,
  shoe: string,
  patch: string | null,
  stripe: string | null,
): void {
  const hip = [hipX, g.hipY - 1];
  const ankle = [foot[0], foot[1] + 2];
  const knee = joint(hip[0], hip[1], ankle[0], ankle[1], g.legH - 1, 1);
  p.chain([hip, knee, ankle], [pants, pants], g.legW);
  // A racing stripe down the front of a tracksuit leg.
  if (stripe) {
    const edge = g.legW - 1;
    p.line([[hip[0] + edge, hip[1]], [knee[0] + edge, knee[1]], [ankle[0] + edge, ankle[1]]], stripe);
  }
  if (patch) p.rect(knee[0], knee[1], Math.min(3, g.legW), 2, patch);
  // The shoe points forward, with a white sole.
  p.box(foot[0] - 1, foot[1], g.legW + 3, 3, shoe, shade(shoe, 0.4), shoe);
  p.rect(foot[0] - 1, foot[1], g.legW + 3, 1, WHITE);
}

function drawTorso(p: Painter, c: CharacterDef, g: Geometry, pose: Pose, pal: Palette): void {
  const x = -g.torsoW / 2 + (pose.lean >> 1);
  const y = g.hipY - 1 - pose.bob;
  const w = g.torsoW;
  const h = g.torsoH + 1;
  const outfit = c.look.outfit;
  const seed = c.lookSeed;

  if (outfit === 'armor') {
    p.box(x, y, w, h, METAL, METAL_LIGHT, METAL_DARK);
    // A dented chest plate with rivets and a painted emblem.
    p.rect(x + 1, y + h - 3, 1, 1, METAL_DARK);
    p.rect(x + w - 2, y + h - 3, 1, 1, METAL_DARK);
    p.rect(x + (w >> 1) - 1, y + (h >> 1), 3, 3, pal.trim);
    p.rect(x + (w >> 1), y + (h >> 1) + 1, 1, 1, pal.trimLight);
    p.rect(x, y + 3, w, 1, METAL_DARK);
  } else {
    p.box(x, y, w, h, pal.body, pal.bodyLight, pal.bodyDark);
    if (outfit === 'jacket') {
      // Open at the front over a white shirt, with a collar.
      p.rect(x + w - 4, y + 1, 2, h - 2, WHITE);
      p.rect(x + w - 5, y + 1, 1, h - 2, pal.bodyDark);
      p.rect(x + w - 5, y + h - 2, 4, 2, pal.trim);
    } else if (outfit === 'hoodie') {
      // A front pocket and two drawstrings.
      p.rect(x + w - 7, y + 2, 5, 3, pal.bodyDark);
      p.rect(x + w - 3, y + h - 4, 1, 3, WHITE);
      p.rect(x + w - 5, y + h - 4, 1, 2, WHITE);
    } else if (outfit === 'tank') {
      // Bare shoulders.
      p.rect(x, y + h - 3, 2, 3, pal.skin);
      p.rect(x + w - 2, y + h - 3, 2, 3, pal.skin);
      p.rect(x + 2, y + h - 1, w - 4, 1, pal.skin);
      p.rect(x + 2, y + (h >> 1), w - 4, 1, pal.trim);
    } else if (outfit === 'tracksuit') {
      // Zipped to the neck, with a stripe on the chest.
      p.rect(x + w - 3, y + 1, 1, h - 1, WHITE);
      p.rect(x, y + h - 4, w - 3, 1, pal.trim);
      p.rect(x, y + h - 6, w - 3, 1, pal.trim);
    } else if (outfit === 'suit') {
      // A white shirt front, lapels and a loud tie.
      p.rect(x + w - 5, y + 2, 4, h - 3, WHITE);
      p.rect(x + w - 6, y + 2, 1, h - 3, pal.bodyDark);
      p.rect(x + w - 3, y + 3, 1, h - 5, pal.trim);
      p.rect(x + w - 4, y + h - 3, 3, 1, pal.trim);
    } else if (outfit === 'overalls') {
      // A shirt under a bib with two buttons.
      p.rect(x, y + h - 4, w, 4, pal.trim);
      p.rect(x + 2, y, w - 4, h - 2, pal.body);
      p.rect(x + 2, y + h - 3, 1, 3, pal.bodyDark);
      p.rect(x + w - 3, y + h - 3, 1, 3, pal.bodyDark);
      p.rect(x + 2, y + h - 4, 1, 1, WHITE);
      p.rect(x + w - 3, y + h - 4, 1, 1, WHITE);
    } else {
      // A tee with a stripe across the chest.
      p.rect(x, y + h - 5, w, 2, pal.trim);
    }
    if (outfit !== 'overalls' && outfit !== 'tracksuit') {
      // A belt with a buckle.
      p.rect(x, y, w, 2, pal.pantsDark);
      p.rect(x + w - 4, y, 2, 2, pal.trimLight);
    }
  }
  // Junk: a sticker or a strip of tape, different for every name.
  if (seed & 2 && h >= 9) {
    p.rect(x + 1, y + 3, 3, 3, pal.trimLight);
    p.rect(x + 2, y + 4, 1, 1, OUTLINE);
  } else if (h >= 9) {
    p.rect(x + 1, y + 4, 2, 1, METAL_LIGHT);
    p.rect(x + 2, y + 5, 2, 1, METAL_LIGHT);
  }
}

function drawHair(p: Painter, c: CharacterDef, x: number, y: number, g: Geometry, pal: Palette, sway: number): void {
  const { headW: w, headH: h } = g;
  const hair = pal.hair;
  const light = pal.hairLight;
  const style = c.look.hair;
  if (style === 'none') {
    p.rect(x + w - 4, y + h - 2, 2, 1, pal.skinLight);
    return;
  }
  // Every style covers the top and the back of the head.
  const cover = Math.max(2, Math.round(h * 0.28));
  p.rect(x, y + h - cover, w, cover, hair);
  p.rect(x, y + Math.round(h * 0.4), 2, h - Math.round(h * 0.4), hair);
  p.rect(x + 2, y + h - 1, w - 4, 1, light);

  if (style === 'afro') {
    p.shape(
      [
        [x - 3, y + h - cover - 1, w + 5, cover + 3],
        [x - 2, y + h + 2, w + 3, 2],
        [x - 3, y + Math.round(h * 0.35), 4, h - cover - Math.round(h * 0.35)],
      ],
      hair,
      light,
      hair,
    );
    p.rect(x, y + h + 1, 2, 1, light);
    p.rect(x + w - 3, y + h, 2, 1, light);
  } else if (style === 'mohawk') {
    p.shape(
      [
        [x + 1, y + h, w - 3, 2],
        [x + 2, y + h + 2, w - 5, 2],
        [x + 3, y + h + 4, Math.max(2, w - 8), 1],
      ],
      hair,
      light,
      hair,
    );
  } else if (style === 'long') {
    p.box(x - 2, y - 4, 4, h + 2, hair, light, hair);
    p.rect(x, y + h - cover, w, cover, hair);
  } else if (style === 'ponytail') {
    p.box(x - 3 - sway, y + h - 6, 3, 3, hair, light, hair);
    p.box(x - 5 - sway * 2, y + h - 10, 3, 5, hair, light, hair);
  } else if (style === 'spiky') {
    for (let i = 0; i * 3 < w - 1; i++) {
      p.box(x + i * 3, y + h, 2, 2 + (i & 1) * 2, hair, light, hair);
    }
  } else if (style === 'bun') {
    p.box(x, y + h, 4, 3, hair, light, hair);
  }
}

function drawHeadwear(
  p: Painter,
  c: CharacterDef,
  x: number,
  y: number,
  eyeY: number,
  g: Geometry,
  pal: Palette,
  pose: Pose,
): void {
  const { headW: w, headH: h } = g;
  const top = y + h;
  const sway = pose.bob > 0 ? 1 : 0;
  switch (c.look.headwear) {
    case 'cap':
      p.box(x, top - 3, w, 4, pal.trim, pal.trimLight, pal.trimDark);
      p.box(x + w - 1, top - 3, 4, 1, pal.trimDark, pal.trim, pal.trimDark);
      break;
    case 'beanie':
      p.box(x, top - 3, w, 5, pal.trim, pal.trimLight, pal.trimDark);
      p.rect(x, top - 3, w, 1, pal.trimDark);
      p.box(x + (w >> 1) - 1, top + 2, 2, 2, WHITE, WHITE, METAL_LIGHT);
      break;
    case 'headphones':
      p.rect(x + 1, top, w - 3, 1, OUTLINE);
      p.rect(x, top - 2, 1, 2, OUTLINE);
      p.box(x + 1, eyeY - 1, 2, 4, pal.trim, pal.trimLight, pal.trimDark);
      break;
    case 'bandana':
      p.rect(x, top - 4, w, 2, pal.trim);
      p.rect(x, top - 4, w, 1, pal.trimDark);
      p.box(x - 3, top - 5 - sway, 3, 2, pal.trim, pal.trimLight, pal.trimDark);
      p.box(x - 4, top - 8 - sway, 2, 2, pal.trim, pal.trimLight, pal.trimDark);
      break;
    case 'hat':
      p.shape(
        [
          [x - 3, top - 2, w + 6, 2],
          [x, top, w, 4],
        ],
        '#2b2b3a',
        '#4a4a61',
        '#2b2b3a',
      );
      p.rect(x, top, w, 1, pal.trim);
      break;
    case 'bucket':
      // A dented bucket for a helmet, with a slit to see through.
      p.shape(
        [
          [x - 1, y + 2, w + 2, h - 3],
          [x, y + h - 1, w, 2],
        ],
        METAL,
        METAL_LIGHT,
        METAL_DARK,
      );
      p.rect(x - 1, y + 2, w + 2, 2, pal.trim);
      p.rect(x + w - 7, eyeY, 7, 2, OUTLINE);
      p.rect(x + 2, y + h - 3, 1, 1, METAL_DARK);
      p.rect(x + 3, y + h - 4, 2, 1, METAL_DARK);
      break;
    case 'cone': {
      // A traffic cone worn as a hat.
      const slice = 3;
      p.shape(
        [
          [x - 1, top - 2, w + 2, 2],
          [x + 1, top, w - 2, slice],
          [x + 3, top + slice, w - 6, slice],
          [x + (w >> 1) - 1, top + slice * 2, 2, 2],
        ],
        pal.trim,
        pal.trimLight,
        pal.trimDark,
      );
      p.rect(x + 1, top + 1, w - 2, 1, WHITE);
      break;
    }
    case 'ears':
      // A hood with two pointy ears.
      p.rect(x, top - 3, w - 2, 3, pal.body);
      p.rect(x, y + 2, 2, h - 4, pal.body);
      p.box(x, top, 3, 3, pal.body, pal.bodyLight, pal.body);
      p.box(x + w - 5, top, 3, 3, pal.body, pal.bodyLight, pal.body);
      p.rect(x + 1, top, 1, 2, pal.trim);
      p.rect(x + w - 4, top, 1, 2, pal.trim);
      break;
    case 'crown':
      // A crown cut from a tin can.
      p.box(x + 1, top - 1, w - 2, 2, '#ffd43b', '#fff3bf', '#e0a800');
      for (let i = 0; i * 3 < w - 3; i++) {
        p.box(x + 1 + i * 3, top + 1, 2, 2, '#ffd43b', '#fff3bf', '#ffd43b');
      }
      p.rect(x + (w >> 1), top - 1, 1, 1, pal.trim);
      break;
    case 'antenna':
      // A headset with a wobbly antenna.
      p.box(x + 1, eyeY - 1, 2, 4, METAL_DARK, METAL, METAL_DARK);
      p.rect(x + 2, top, 1, 5, OUTLINE);
      p.rect(x + 1 - sway, top + 5, 3, 3, OUTLINE);
      p.rect(x + 2 - sway, top + 6, 1, 1, pal.trimLight);
      break;
    case 'tv': {
      // An old TV set worn over the whole head.
      p.box(x - 2, y - 1, w + 4, h + 3, METAL_DARK, METAL, OUTLINE);
      p.rect(x + 1, y + 1, w - 1, h - 2, SCREEN);
      const ey = y + (h >> 1);
      if (pose.hurt) {
        p.rect(x + w - 8, ey, 3, 1, GLOW);
        p.rect(x + w - 3, ey, 3, 1, GLOW);
      } else {
        p.rect(x + w - 7, ey, 2, 3, GLOW);
        p.rect(x + w - 3, ey, 2, 3, GLOW);
      }
      p.rect(x + w - 7, y + 2, 5, 1, GLOW);
      p.rect(x - 1, y + h - 2, 1, 1, pal.trim);
      p.rect(x - 1, y + h - 4, 1, 1, pal.trimLight);
      // Rabbit-ear aerials.
      p.rect(x + 1, top + 2, 1, 3, OUTLINE);
      p.rect(x, top + 5, 1, 2, OUTLINE);
      p.rect(x + w - 2, top + 2, 1, 3, OUTLINE);
      p.rect(x + w - 1, top + 5, 1, 2, OUTLINE);
      break;
    }
    default:
      break;
  }
}

function drawHead(p: Painter, c: CharacterDef, g: Geometry, pose: Pose, pal: Palette): void {
  const { headW: w, headH: h } = g;
  const x = -w / 2 + 1 + pose.lean;
  const y = g.chinY + 1 - pose.bob;
  const face = c.look.face;
  const sway = pose.bob > 0 ? 1 : 0;

  // Long hair and hoods hang behind the neck, so they go first.
  if (c.look.outfit === 'hoodie') {
    p.box(x - 2, y - 2, 4, 5, pal.bodyDark, pal.body, pal.bodyDark);
  }

  // The neck, then a head with rounded corners.
  p.rect(x + (w >> 1) - 2, y - 2, 3, 3, pal.skinDark);
  p.shape(
    [
      [x + 1, y, w - 2, 1],
      [x, y + 1, w, h - 2],
      [x + 1, y + h - 1, w - 2, 1],
    ],
    pal.skin,
    pal.skinLight,
    pal.skinDark,
  );
  // An ear, and a nose that sticks out a little.
  p.rect(x + 2, y + Math.round(h * 0.4), 1, 2, pal.skinDark);
  const eyeY = y + Math.round(h * 0.48);
  p.rect(x + w, eyeY - 2, 1, 2, OUTLINE);
  p.rect(x + w - 1, eyeY - 2, 1, 2, pal.skin);

  drawHair(p, c, x, y, g, pal, sway);

  // The face looks forward. Two eyes, set toward the front of the head.
  const e2 = x + w - 3;
  const e1 = e2 - 4;
  const covered = c.look.headwear === 'tv' || c.look.headwear === 'bucket';
  if (!covered) {
    if (pose.hurt || (pose.blink && face !== 'shades' && face !== 'visor')) {
      p.rect(e1, eyeY, 2, 1, OUTLINE);
      p.rect(e2, eyeY, 2, 1, OUTLINE);
    } else if (face === 'shades') {
      p.rect(e1 - 1, eyeY - 1, w - (e1 - 1 - x), 3, OUTLINE);
      p.rect(e1, eyeY + 1, 2, 1, pal.trimLight);
      p.rect(e2, eyeY + 1, 1, 1, WHITE);
      p.rect(x + 1, eyeY + 1, e1 - x - 2, 1, OUTLINE);
    } else if (face === 'visor') {
      p.rect(e1 - 1, eyeY - 1, w - (e1 - 1 - x), 3, OUTLINE);
      p.rect(e1, eyeY, w - (e1 - x) - 1, 1, pal.trim);
      p.rect(e2 + 1, eyeY, 1, 1, WHITE);
    } else {
      p.rect(e1, eyeY - 1, 2, 2, WHITE);
      p.rect(e2, eyeY - 1, 2, 2, WHITE);
      p.rect(e1 + 1, eyeY - 1, 1, 2, OUTLINE);
      p.rect(e2 + 1, eyeY - 1, 1, 2, OUTLINE);
      // Eyebrows.
      const brow = c.look.hair === 'none' ? pal.skinDark : pal.hair;
      p.rect(e1, eyeY + 2, 2, 1, brow);
      p.rect(e2, eyeY + 2, 2, 1, brow);
      if (face === 'angry') {
        p.rect(e1 + 1, eyeY + 1, 1, 1, OUTLINE);
        p.rect(e2, eyeY + 1, 2, 1, OUTLINE);
        p.rect(e1, eyeY + 2, 2, 1, OUTLINE);
      }
      if (face === 'eyepatch') {
        p.rect(e2 - 1, eyeY - 2, 4, 4, OUTLINE);
        p.rect(x + 1, eyeY + 1, w - 2, 1, OUTLINE);
      }
    }
    // The mouth: a line, or wide open when hurt.
    const mouthY = y + Math.max(1, Math.round(h * 0.18));
    if (face === 'mask') {
      p.rect(x + 2, y + 1, w - 2, eyeY - y - 2, pal.trim);
      p.rect(x + 2, y + 1, w - 2, 1, pal.trimDark);
    } else if (face === 'beard') {
      p.rect(x + 3, y, w - 3, eyeY - y - 3, pal.hair);
      p.rect(x + w - 4, mouthY + 1, 3, 1, pal.skinDark);
    } else if (face === 'mustache') {
      p.rect(e2 - 2, mouthY, 4, 1, '#7a2e2e');
      p.rect(e2 - 3, mouthY + 1, 5, 1, pal.hair);
      p.rect(e2 - 3, mouthY, 1, 1, pal.hair);
    } else if (pose.hurt || pose.shout) {
      // Mouth wide open: in pain, or shouting while it swings.
      p.rect(e2 - 2, mouthY - 1, 3, 3, OUTLINE);
      p.rect(e2 - 1, mouthY - 1, 1, 1, '#c8452c');
    } else {
      p.rect(e2 - 2, mouthY, 4, 1, '#7a2e2e');
    }
  }

  drawHeadwear(p, c, x, y, eyeY, g, pal, pose);
}

function drawHand(p: Painter, x: number, y: number, size: number, pal: Palette, glove: boolean): void {
  const half = size >> 1;
  const fill = glove ? pal.trim : pal.skin;
  const light = glove ? pal.trimLight : pal.skinLight;
  const dark = glove ? pal.trimDark : pal.skinDark;
  p.box(x - half, y - half, size, size, fill, light, dark);
  // Knuckles on a big fist.
  if (size >= 5) p.rect(x + half - 2 + (size & 1), y - half + 1, 1, size - 2, dark);
}

/** A joint position: x forward, y up, measured from the middle of the feet. */
export type Point = [number, number];

/**
 * Where every joint of a fighter is in a pose. The picture-based fighters
 * (see puppet.ts) hang their body parts on these points.
 */
export interface Skeleton {
  headH: number;
  torsoH: number;
  /** The natural length of a whole arm and a whole leg. */
  armLen: number;
  legLen: number;
  /** The bottom middle of the torso, and its top middle. */
  hips: Point;
  chest: Point;
  /** Where the neck meets the head. */
  neck: Point;
  backArm: { shoulder: Point; elbow: Point; hand: Point };
  frontArm: { shoulder: Point; elbow: Point; hand: Point };
  backLeg: { hip: Point; knee: Point; foot: Point };
  frontLeg: { hip: Point; knee: Point; foot: Point };
}

/** Work out the skeleton for a pose, using the same joints the kit drawing uses. */
export function skeletonOf(c: CharacterDef, pose: Pose): Skeleton {
  const g = geometryOf(c);
  const shift = pose.lean / 2;
  const shoulderY = g.shoulderY - pose.bob;
  const hipY = g.hipY - pose.bob;
  // The upper body tips forward around the hips.
  const cos = Math.cos(pose.tilt);
  const sin = Math.sin(pose.tilt);
  const tip = (x: number, y: number): Point => {
    const dx = x - shift;
    const dy = y - hipY;
    return [shift + dx * cos + dy * sin, hipY - dx * sin + dy * cos];
  };
  const arm = (shoulderX: number, hand: Point): { shoulder: Point; elbow: Point; hand: Point } => {
    const shoulder = tip(shoulderX, shoulderY);
    const e = joint(shoulder[0], shoulder[1], hand[0], hand[1], g.armLen, -1);
    return { shoulder, elbow: [e[0], e[1]], hand };
  };
  const leg = (hipX: number, foot: Point): { hip: Point; knee: Point; foot: Point } => {
    const hip: Point = [hipX, g.hipY];
    const k = joint(hip[0], hip[1], foot[0], foot[1], g.legH, 1);
    return { hip, knee: [k[0], k[1]], foot };
  };
  const backHipX = -Math.round(g.torsoW / 4) + shift;
  const frontHipX = Math.round(g.torsoW / 4) + shift;
  const frontFoot: Point = pose.kick
    ? [pose.kick.x, pose.kick.y]
    : [frontHipX + pose.legs[1].dx, pose.legs[1].lift];
  return {
    headH: g.headH,
    torsoH: g.torsoH,
    armLen: g.armLen,
    legLen: g.legH,
    hips: [shift, hipY],
    chest: tip(pose.lean, g.chinY - pose.bob),
    neck: tip(pose.lean, g.chinY - pose.bob),
    // A twist brings one shoulder forward and the other back.
    backArm: arm(-g.torsoW / 2 + 2 + shift - pose.turn * 1.5, [pose.back.x, pose.back.y - pose.bob]),
    frontArm: arm(g.torsoW / 2 - 2 + shift + pose.turn * 2.5, [pose.front.x, pose.front.y]),
    backLeg: leg(backHipX, [backHipX + pose.legs[0].dx, pose.legs[0].lift]),
    frontLeg: leg(frontHipX, frontFoot),
  };
}

/**
 * The kit is drawn on whole pixels, so round the pose to them. A tipped
 * upper body becomes a lean, since square pixels cannot rotate.
 */
function snapPose(pose: Pose, g: Geometry): Pose {
  const r = Math.round;
  return {
    ...pose,
    bob: r(pose.bob),
    lean: r(pose.lean + pose.tilt * g.torsoH * 0.7),
    legs: [
      { dx: r(pose.legs[0].dx), lift: r(pose.legs[0].lift) },
      { dx: r(pose.legs[1].dx), lift: r(pose.legs[1].lift) },
    ],
    front: { x: r(pose.front.x), y: r(pose.front.y), size: r(pose.front.size) },
    back: { x: r(pose.back.x), y: r(pose.back.y) },
    kick: pose.kick ? { x: r(pose.kick.x), y: r(pose.kick.y) } : null,
  };
}

/**
 * Draw one fighter.
 * @param feetX screen pixel of the middle of the feet
 * @param feetY screen pixel of the ground under the feet
 * @param flash draw as a white shape (used when hit)
 */
export function drawSprite(
  ctx: Ctx,
  c: CharacterDef,
  pose: Pose,
  feetX: number,
  feetY: number,
  facing: number,
  flash: boolean,
): void {
  const g = geometryOf(c);
  pose = snapPose(pose, g);
  const pal = paletteOf(c);
  const p = new Painter(ctx, feetX, feetY, facing, flash);
  const seed = c.lookSeed;
  const outfit = c.look.outfit;
  const shoulderY = g.shoulderY - pose.bob;
  const shift = pose.lean >> 1;

  // Sleeves: long, short, or none at all.
  const long =
    outfit === 'jacket' ||
    outfit === 'hoodie' ||
    outfit === 'armor' ||
    outfit === 'tracksuit' ||
    outfit === 'suit';
  const sleeve = outfit === 'armor' ? METAL_DARK : outfit === 'overalls' ? pal.trim : pal.body;
  const upper = outfit === 'tank' ? pal.skin : sleeve;
  const lower = long ? sleeve : pal.skin;
  const armThick = g.torsoW >= 12 ? 3 : 2;

  if (pose.streaks) {
    for (let i = 0; i < 3; i++) {
      p.rect(-g.torsoW / 2 - 10 - i * 3, g.hipY + 1 + i * 5, 7, 1, pal.trimLight);
    }
  }

  // The back arm first, a little darker, so the body covers its shoulder.
  const backShoulder = [-g.torsoW / 2 + shift, shoulderY - armThick + 1];
  const backHand = [pose.back.x, pose.back.y - pose.bob];
  const backElbow = joint(backShoulder[0], backShoulder[1], backHand[0], backHand[1], g.armLen, -1);
  p.chain(
    [backShoulder, backElbow, backHand],
    [shade(upper, -0.25), shade(lower, -0.25)],
    armThick,
  );
  drawHand(p, backHand[0] + 1, backHand[1] + 1, 3, pal, false);

  // Legs. The feet stand under the hips unless the pose moves them.
  const backHip = -Math.round(g.torsoW / 4) - (g.legW >> 1) + shift;
  const frontHip = Math.round(g.torsoW / 4) - (g.legW >> 1) + shift;
  const backFoot = [backHip + pose.legs[0].dx, pose.legs[0].lift];
  const frontFoot = pose.kick
    ? [pose.kick.x - (g.legW >> 1), pose.kick.y - 1]
    : [frontHip + pose.legs[1].dx, pose.legs[1].lift];
  // Odd shoes: one in the trim colour, sometimes one plain white.
  const oddShoe = seed & 4 ? WHITE : pal.trimDark;
  const stripe = outfit === 'tracksuit' ? pal.trim : null;
  drawLeg(p, g, backHip, backFoot, pal.pantsDark, oddShoe, null, null);
  drawLeg(p, g, frontHip, frontFoot, pal.pants, pal.trim, seed & 1 ? pal.trimLight : null, stripe);

  drawTorso(p, c, g, pose, pal);
  if (outfit === 'armor') {
    // Shoulder plates.
    p.box(-g.torsoW / 2 - 2 + shift, shoulderY - 1, 4, 4, pal.trim, pal.trimLight, pal.trimDark);
  }
  drawHead(p, c, g, pose, pal);

  // The front arm last, so a punch is drawn over everything.
  const frontShoulder = [g.torsoW / 2 - armThick + shift, shoulderY - armThick + 1];
  const frontHand = [pose.front.x, pose.front.y - (pose.front.size > 3 ? 0 : pose.bob)];
  const frontElbow = joint(
    frontShoulder[0],
    frontShoulder[1],
    frontHand[0],
    frontHand[1],
    g.armLen,
    -1,
  );
  p.chain([frontShoulder, frontElbow, frontHand], [upper, lower], armThick);
  drawHand(p, frontHand[0] + 1, frontHand[1] + 1, pose.front.size, pal, outfit === 'armor');
}
