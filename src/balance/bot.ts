// A very simple computer player, and a way to play whole matches without a
// screen. This is the seed of the Balance Lab: it is good enough to spot a
// character that is far too strong, but too crude to settle close calls.

import { FP, idiv } from '../sim/fixed';
import { Btn } from '../sim/input';
import { createState, step, type MatchConfig, METER_MAX } from '../sim/sim';
import { Action, Winner, type SimState } from '../sim/types';

/** Ten minutes of game time. A match that runs this long counts as unfinished. */
export const MAX_MATCH_TICKS = 36000;

/** A repeatable source of "random" numbers from 0 to 65535. */
export function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state >>> 16;
  };
}

/** Make a bot for one player. Call it each tick to get its buttons. */
export function makeBot(
  index: number,
  cfg: MatchConfig,
  rng: () => number,
): (s: SimState) => number {
  const solids = cfg.stage.solids;
  // Attack from as far as this character's own ground moves reach, so a
  // short-armed fighter steps in close and a long-armed one keeps its distance.
  const { neutral, side } = cfg.chars[index].moves;
  const armLength = Math.max(
    neutral.hit.x + idiv(neutral.hit.w, 2),
    side.hit.x + idiv(side.hit.w, 2),
  );
  let prev = 0;
  return (s) => {
    const me = s.fighters[index];
    // Fight the nearest opponent still in the match.
    let foeIndex = index === 0 ? 1 : 0;
    let nearest = Infinity;
    s.fighters.forEach((f, i) => {
      const d = Math.abs(f.x - me.x) + Math.abs(f.y - me.y);
      if (i !== index && f.action !== Action.Dead && f.stocks > 0 && d < nearest) {
        nearest = d;
        foeIndex = i;
      }
    });
    const foe = s.fighters[foeIndex];
    const attackRange = armLength + idiv(cfg.chars[foeIndex].bodyW, 2) - 4 * FP;
    let out = 0;
    // A button only counts as pressed if it was up on the tick before.
    const tap = (button: number) => {
      if (!(prev & button)) out |= button;
    };

    // Keep holding jump while rising, so jumps go to their full height.
    if (prev & Btn.Jump && me.vy < 0 && !me.grounded) out |= Btn.Jump;

    // The nearest solid ground, and whether the bot is over it.
    let floor = solids[0];
    let overGround = false;
    for (const s of solids) {
      const middle = idiv(s.left + s.right, 2);
      if (Math.abs(me.x - middle) < Math.abs(me.x - idiv(floor.left + floor.right, 2))) floor = s;
      if (me.x >= s.left && me.x <= s.right) overGround = true;
    }
    if (me.action === Action.Ledge) {
      // Climb back up, with a fresh press every other tick.
      if (me.moveFrame > 8 && me.moveFrame % 2 === 1) out |= me.x < floor.left ? Btn.Right : Btn.Left;
    } else if (!overGround) {
      // Get back to the stage.
      out |= me.x < floor.left ? Btn.Right : Btn.Left;
      if (me.vy > 0) tap(Btn.Jump);
      if (me.y > floor.top && rng() % 8 === 0) tap(Btn.Special);
    } else if (foe.action !== Action.Dead) {
      const dx = foe.x - me.x;
      const dy = foe.y - me.y;
      const toward = dx > 0 ? Btn.Right : Btn.Left;
      const near = Math.abs(dx) < attackRange && Math.abs(dy) < 44 * FP;
      if (near) {
        const roll = rng() % 10;
        if (me.meter >= METER_MAX && roll < 3) {
          out |= toward;
          tap(Btn.Attack | Btn.Special);
        } else if (me.action === Action.Attack && me.connected) {
          // Keep a chain going.
          out |= roll < 5 ? toward : roll < 8 ? Btn.Up : Btn.Down;
          tap(Btn.Attack);
        } else if (roll < 4) {
          out |= toward;
          tap(Btn.Attack);
        } else if (roll < 6) {
          tap(Btn.Attack);
        } else if (roll < 7 && dy < 0) {
          out |= Btn.Up;
          tap(Btn.Attack);
        } else if (roll < 8) {
          out |= toward;
          tap(Btn.Special);
        } else if (roll < 9) {
          out |= Btn.Down;
          tap(Btn.Attack);
        }
      } else {
        out |= toward;
        if (dy < -30 * FP && rng() % 12 === 0) tap(Btn.Jump);
        if (Math.abs(dx) > 70 * FP && rng() % 40 === 0) tap(Btn.Special);
      }
    }
    prev = out;
    return out;
  };
}

/** Play one bot match to the end and return the final state. */
export function playBotMatch(cfg: MatchConfig, seed: number): SimState {
  const s = createState(cfg);
  const rng = makeRng(seed);
  const bots = cfg.chars.map((_, i) => makeBot(i, cfg, rng));
  while (s.winner === Winner.None && s.tick < MAX_MATCH_TICKS) {
    step(
      s,
      bots.map((bot) => bot(s)),
      cfg,
    );
  }
  return s;
}
