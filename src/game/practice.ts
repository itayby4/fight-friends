// A small practice stage: one fighter with the real controls of the game.
// It runs the same simulation as a fight, so every move feels as it will in
// a match.
//
// The simulation needs two fighters. The second one stands far away, where
// nothing reaches it, and it is never drawn.

import type { CharacterDef } from '../sim/character';
import { FP, fromPx } from '../sim/fixed';
import { Btn } from '../sim/input';
import { createState, METER_MAX, step, type MatchConfig } from '../sim/sim';
import type { StageDef } from '../sim/stage';
import { Action, MoveSlot, Winner, type SimState } from '../sim/types';
import { resetAnimation } from './animator';
import { resetClips } from './clips';
import { drawFighters } from './render';

/** The keys of player 1 and of player 2: both sets move the fighter. */
const KEYS: Record<string, number> = {
  KeyA: Btn.Left,
  KeyD: Btn.Right,
  KeyW: Btn.Up | Btn.Jump,
  KeyS: Btn.Down,
  KeyF: Btn.Attack,
  KeyG: Btn.Special,
  KeyH: Btn.Shield,
  ArrowLeft: Btn.Left,
  ArrowRight: Btn.Right,
  ArrowUp: Btn.Up | Btn.Jump,
  ArrowDown: Btn.Down,
  KeyK: Btn.Attack,
  KeyL: Btn.Special,
  Semicolon: Btn.Shield,
};

/** The floor, in pixels from the top of the world. */
const FLOOR = 300;
/** Where the second fighter stands, in pixels: far away from everything. */
const FAR = 4000;
/** Screen pixels per world pixel, while the fighter is near the ground. */
const ZOOM = 2;
/** The view never goes further away than this. */
const ZOOM_MIN = 0.9;
/** Empty room that stays over the head of the fighter, in screen pixels. */
const HEAD_ROOM = 14;
const TICK_MS = 1000 / 60;

/** A huge flat floor, so nobody falls off. */
const STAGE: StageDef = {
  name: 'Practice',
  solids: [{ left: fromPx(-6000), right: fromPx(6000), top: fromPx(FLOOR), bottom: fromPx(FLOOR + 100) }],
  platforms: [],
  blast: { left: fromPx(-5800), right: fromPx(5800), top: fromPx(-4000), bottom: fromPx(FLOOR + 300) },
  spawns: [
    { x: fromPx(0), y: fromPx(FLOOR) },
    { x: fromPx(FAR), y: fromPx(FLOOR) },
  ],
  respawnY: fromPx(FLOOR - 200),
};

export interface Practice {
  /** A key went down or up. True when it is a key of the game. */
  key(code: string, down: boolean): boolean;
  /** Let go of every key (the window lost the keyboard). */
  release(): void;
  /** Run the fight up to now. `now` is in milliseconds. */
  update(now: number): void;
  /**
   * Draw the marks on the floor and the fighter. `floor` is the row of the
   * canvas where the feet stand. The ground never moves: for a high jump the
   * view goes further away, so the fighter and the ground stay in the picture.
   */
  draw(ctx: CanvasRenderingContext2D, w: number, floor: number): void;
}

export function isPracticeKey(code: string): boolean {
  return code in KEYS;
}

export function createPractice(me: CharacterDef, other: CharacterDef): Practice {
  const cfg: MatchConfig = { stage: STAGE, chars: [me, other] };
  const held = new Set<string>();
  let s: SimState = createState(cfg);
  let last = -1;
  let owed = 0;
  /** The middle of the view in world pixels, and its size: screen pixels per world pixel. */
  let camX = 0;
  let zoom = ZOOM;
  resetAnimation();
  resetClips();

  const restart = (): void => {
    s = createState(cfg);
    resetAnimation();
    resetClips();
  };

  const tick = (): void => {
    let mask = 0;
    for (const code of held) mask |= KEYS[code] ?? 0;
    const mine = s.fighters[0];
    // The super is there to try at any time.
    if (!(mine.action === Action.Attack && mine.move === MoveSlot.Super)) mine.meter = METER_MAX;
    step(s, [mask, 0], cfg);
    // The fighter got out of the world after all: start again.
    if (s.winner !== Winner.None || mine.action === Action.Dead || Math.abs(mine.x) > fromPx(FAR - 600)) restart();
  };

  return {
    key(code, isDown) {
      if (!(code in KEYS)) return false;
      if (isDown) held.add(code);
      else held.delete(code);
      return true;
    },
    release() {
      held.clear();
    },
    update(now) {
      if (last < 0) last = now;
      // A page that was hidden for a while must not run a thousand ticks at once.
      owed = Math.min(owed + (now - last), TICK_MS * 5);
      last = now;
      while (owed >= TICK_MS) {
        owed -= TICK_MS;
        tick();
      }
    },
    draw(ctx, w, floor) {
      const mine = s.fighters[0];
      // The fighter stays in the middle. The floor marks show how it moves.
      camX += (mine.x / FP - camX) * 0.25;
      // The top of the head over the floor, in world pixels. The view is as
      // near as it can be with the head still in the picture.
      const head = FLOOR - mine.y / FP + me.bodyH / FP;
      const want = Math.max(ZOOM_MIN, Math.min(ZOOM, (floor - HEAD_ROOM) / Math.max(1, head)));
      // Away fast, so the head is never cut off. Back slowly, so the picture is calm.
      zoom += (want - zoom) * (want < zoom ? 0.4 : 0.06);

      // Marks on the floor, so that a run can be seen.
      ctx.fillStyle = '#6b4a52';
      const half = w / 2 / zoom;
      for (let x = Math.floor((camX - half) / 40) * 40; x < camX + half + 40; x += 40) {
        ctx.fillRect(Math.round(w / 2 + (x - camX) * zoom), floor + 8, 3, 8);
      }
      ctx.save();
      ctx.translate(w / 2, floor);
      ctx.scale(zoom, zoom);
      ctx.translate(-camX, -FLOOR);
      drawFighters(ctx, s, cfg, s.tick, [0]);
      ctx.restore();
    },
  };
}
