// Makes the fighters move smoothly. The pose code in sprites.ts says where a
// fighter's body should be in each moment of the fight; this file remembers
// where it was a moment ago and eases it there, with springy parts that lag
// behind, squash and stretch, tumbling, and a smear behind each strike.
//
// It only reads the fight and never changes it, so the fight, replays and
// online play stay exact. It may use any numbers it likes.

import type { CharacterDef } from '../sim/character';
import { Action, Winner, type FighterState } from '../sim/types';
import { addDust } from './effects';
import { endPose, isStriking, poseOf, type Pose } from './sprites';

type Ctx = CanvasRenderingContext2D;

const TAU = Math.PI * 2;

interface Spring {
  x: number;
  v: number;
}

/** A curved smear behind a fist or foot, in the fighter's own coordinates (x forward, y up). */
interface Smear {
  from: [number, number];
  bend: [number, number];
  to: [number, number];
  life: number;
  color: string;
  width: number;
}

interface Memory {
  /** The last clock tick this memory was moved to. */
  clock: number;
  simTick: number;
  pose: Pose | null;
  head: Spring;
  squash: Spring;
  tumble: number;
  grounded: boolean;
  vy: number;
  vx: number;
  action: number;
  facing: number;
  striking: boolean;
  smear: Smear | null;
}

const memories = new Map<number, Memory>();

/** Forget everything, for a new match. */
export function resetAnimation(): void {
  memories.clear();
}

function fresh(): Memory {
  return {
    clock: -1,
    simTick: -1,
    pose: null,
    head: { x: 0, v: 0 },
    squash: { x: 1, v: 0 },
    tumble: 0,
    grounded: true,
    vy: 0,
    vx: 0,
    action: Action.Free,
    facing: 1,
    striking: false,
    smear: null,
  };
}

function approach(from: number, to: number, k: number): number {
  return from + (to - from) * k;
}

function spring(s: Spring, target: number, stiffness: number, damping: number): void {
  s.v = (s.v + (target - s.x) * stiffness) * damping;
  s.x += s.v;
}

function copyPose(p: Pose): Pose {
  return {
    ...p,
    legs: [{ ...p.legs[0] }, { ...p.legs[1] }],
    front: { ...p.front },
    back: { ...p.back },
    kick: p.kick ? { ...p.kick } : null,
  };
}

/** Ease every part of `cur` toward `target`. Each part has its own speed. */
function ease(cur: Pose, target: Pose, body: number, hands: number, backHand: number, legs: number): void {
  cur.bob = approach(cur.bob, target.bob, body);
  cur.lean = approach(cur.lean, target.lean, body);
  cur.tilt = approach(cur.tilt, target.tilt, body);
  cur.turn = approach(cur.turn, target.turn, body);
  cur.front.x = approach(cur.front.x, target.front.x, hands);
  cur.front.y = approach(cur.front.y, target.front.y, hands);
  cur.front.size = approach(cur.front.size, target.front.size, hands);
  cur.back.x = approach(cur.back.x, target.back.x, backHand);
  cur.back.y = approach(cur.back.y, target.back.y, backHand);
  for (let i = 0; i < 2; i++) {
    cur.legs[i].dx = approach(cur.legs[i].dx, target.legs[i].dx, legs);
    cur.legs[i].lift = approach(cur.legs[i].lift, target.legs[i].lift, legs);
  }
  cur.kick = target.kick ? { ...target.kick } : null;
  cur.hurt = target.hurt;
  cur.blink = target.blink;
  cur.shout = target.shout;
  cur.streaks = target.streaks;
  cur.tick = target.tick;
  cur.headTilt = target.headTilt;
}

/** What the fight looks like to the animator. */
export interface AnimView {
  tick: number;
  hitstop: number;
  winner: number;
}

/**
 * The pose to draw for one fighter this frame.
 * @param key a number that stays the same for this fighter (its player number)
 * @param clock a counter that goes up by one every game tick, even while the fight is paused or over
 */
export function animate(
  key: number,
  f: FighterState,
  c: CharacterDef,
  view: AnimView,
  clock: number,
): Pose {
  let mem = memories.get(key);
  if (!mem) {
    mem = fresh();
    memories.set(key, mem);
  }
  const steps = clock - mem.clock;
  const jumped =
    mem.pose === null ||
    steps < 0 ||
    steps > 6 ||
    view.tick < mem.simTick ||
    view.tick > mem.simTick + 12;
  if (jumped) {
    // A new match, a replay, or a jump in time: start from where the fight is.
    const start = targetPose(key, f, c, view, clock);
    Object.assign(mem, fresh());
    mem.pose = copyPose(start);
    mem.grounded = f.grounded;
    mem.facing = f.facing;
    mem.action = f.action;
    mem.clock = clock;
    mem.simTick = view.tick;
  } else {
    for (let i = 0; i < steps; i++) stepMemory(mem, key, f, c, view, clock - steps + 1 + i);
    mem.clock = clock;
    mem.simTick = view.tick;
  }

  const out = copyPose(mem.pose!);
  out.headTilt += mem.head.x;
  out.squash = mem.squash.x;
  if (out.spin === 0) out.spin = mem.tumble;
  // Frozen by a hit: the one who was hit shakes.
  if (view.hitstop > 0 && f.action === Action.Hitstun) out.shake = clock & 2 ? 1.2 : -1.2;
  return out;
}

function targetPose(key: number, f: FighterState, c: CharacterDef, view: AnimView, clock: number): Pose {
  if (view.winner !== Winner.None && f.action !== Action.Dead) {
    return endPose(c, clock, view.winner === key);
  }
  return poseOf(f, c, clock);
}

/** Move one fighter's memory forward by one tick. */
function stepMemory(mem: Memory, key: number, f: FighterState, c: CharacterDef, view: AnimView, clock: number): void {
  const cur = mem.pose!;
  const frozen = view.hitstop > 0 && view.winner === Winner.None;
  if (frozen) {
    // Hold the pose during the freeze, so the hit reads clearly.
    if (mem.smear) mem.smear.life = Math.max(mem.smear.life, 2);
    return;
  }
  const target = targetPose(key, f, c, view, clock);
  const striking = view.winner === Winner.None && isStriking(f, c);
  const attacking = f.action === Action.Attack;

  // The striking limb is never late: it is on the hitbox on the first active
  // tick. Everything else follows at its own speed.
  if (striking && !mem.striking) {
    const from = target.kick
      ? ([cur.legs[1].dx + 3, cur.legs[1].lift] as [number, number])
      : ([cur.front.x, cur.front.y] as [number, number]);
    const to = target.kick
      ? ([target.kick.x, target.kick.y] as [number, number])
      : ([target.front.x, target.front.y] as [number, number]);
    // The smear bulges away from the body, like a real swing.
    const mid: [number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const len = Math.hypot(dx, dy) || 1;
    const side = dy >= 0 ? 1 : -1;
    const bend: [number, number] = [mid[0] - (dy / len) * len * 0.35 * side, mid[1] + (dx / len) * len * 0.35 * side];
    mem.smear = { from, bend, to, life: 7, color: c.colors.trim, width: Math.max(3, target.front.size) };
  }

  const prevLean = cur.lean;
  if (striking) {
    ease(cur, target, 0.6, 1, 0.5, 0.6);
  } else if (attacking) {
    ease(cur, target, 0.45, 0.55, 0.35, 0.5);
  } else if (f.action === Action.Hitstun) {
    ease(cur, target, 0.5, 0.45, 0.35, 0.45);
  } else {
    const running = f.grounded && Math.abs(f.vx) > 64;
    ease(cur, target, 0.3, 0.38, 0.24, running ? 0.65 : 0.4);
  }
  cur.spin = target.spin;

  // The head lags behind the body, then catches up with a little wobble.
  mem.head.v -= (cur.lean - prevLean) * 0.06;
  spring(mem.head, 0, 0.18, 0.72);

  // Squash and stretch.
  if (!mem.grounded && f.grounded && mem.vy > 500) {
    mem.squash.x = 1 - Math.min(0.28, mem.vy / 6000);
    mem.squash.v = 0;
  } else if (mem.grounded && !f.grounded && f.vy < 0) {
    mem.squash.x = 1.2;
    mem.squash.v = 0;
  } else if (f.action === Action.Hitstun && mem.action !== Action.Hitstun) {
    mem.squash.x = 0.84;
    mem.squash.v = 0;
  }
  spring(mem.squash, target.squash, 0.3, 0.62);

  // Knocked flying: tumble head over heels. Otherwise roll back upright.
  const speed = Math.hypot(f.vx, f.vy);
  if (f.action === Action.Hitstun && !f.grounded && speed > 1500) {
    const way = f.vx * f.facing >= 0 ? -1 : 1;
    mem.tumble += way * Math.min(0.45, speed / 9000);
  } else if (mem.tumble !== 0) {
    let t = mem.tumble % TAU;
    if (t > Math.PI) t -= TAU;
    if (t < -Math.PI) t += TAU;
    mem.tumble = Math.abs(t) < 0.02 ? 0 : t * 0.7;
  }

  // Dust when turning around at speed, or bursting into a run.
  if (f.grounded && f.action === Action.Free) {
    const fast = Math.abs(f.vx) > c.runSpeed * 0.45;
    if (fast && f.facing !== mem.facing) addDust(f.x, f.y, -f.facing);
    else if (fast && Math.abs(mem.vx) < 64) addDust(f.x, f.y, -f.facing);
  }

  if (mem.smear) {
    mem.smear.life--;
    if (mem.smear.life <= 0) mem.smear = null;
  }
  mem.striking = striking;
  mem.grounded = f.grounded;
  mem.vy = f.vy;
  mem.vx = f.vx;
  mem.action = f.action;
  mem.facing = f.facing;
}

/** Draw the smear of a strike, if there is one. Call it right after drawing the fighter. */
export function drawSmear(ctx: Ctx, key: number, feetX: number, feetY: number, facing: number): void {
  const s = memories.get(key)?.smear;
  if (!s) return;
  const x = (p: [number, number]) => feetX + p[0] * facing;
  const y = (p: [number, number]) => feetY - p[1];
  const fade = s.life / 7;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.55 * fade;
  ctx.strokeStyle = s.color;
  ctx.lineWidth = s.width * (0.6 + fade * 0.6);
  ctx.beginPath();
  ctx.moveTo(x(s.from), y(s.from));
  ctx.quadraticCurveTo(x(s.bend), y(s.bend), x(s.to), y(s.to));
  ctx.stroke();
  ctx.globalAlpha = 0.8 * fade;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1, s.width * 0.3);
  ctx.stroke();
  ctx.restore();
}
