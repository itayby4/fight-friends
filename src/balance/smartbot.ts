// A bot that thinks ahead. Every few ticks it copies the fight, tries each
// thing it could do, plays the real simulation a short way into the future,
// and picks what worked best. Because it uses the real simulation, it learns
// each character's true reach and timing without any hand-written rules.
//
// It is the bot the balance league uses. It is still not a human: it sees
// only about half a second ahead and assumes the opponent keeps doing what
// they are doing.

import { FP, idiv } from '../sim/fixed';
import { Btn } from '../sim/input';
import { cloneState, createState, step, type MatchConfig } from '../sim/sim';
import { Action, Winner, type FighterState, type SimState } from '../sim/types';
import { makeRng, MAX_MATCH_TICKS } from './bot';

/** How far ahead the bot looks, in ticks. */
const HORIZON = 28;

interface Plan {
  name: string;
  /** Ticks before the bot may change its mind. */
  commit: number;
  /** Buttons for tick `t` of the plan. `toward` and `away` are direction buttons. */
  buttons: (t: number, toward: number, away: number) => number;
}

const PLANS: Plan[] = [
  { name: 'wait', commit: 3, buttons: () => 0 },
  { name: 'walk in', commit: 4, buttons: (_t, toward) => toward },
  { name: 'walk away', commit: 4, buttons: (_t, _toward, away) => away },
  // Holding jump gives a full jump; a single tap gives a short hop.
  { name: 'jump in', commit: 6, buttons: (t, toward) => toward | (t < 14 ? Btn.Jump : 0) },
  { name: 'hop in', commit: 4, buttons: (t, toward) => toward | (t === 0 ? Btn.Jump : 0) },
  { name: 'jump away', commit: 6, buttons: (t, _toward, away) => away | (t < 14 ? Btn.Jump : 0) },
  { name: 'jump up', commit: 6, buttons: (t) => (t < 14 ? Btn.Jump : 0) },
  { name: 'shield', commit: 8, buttons: (t) => (t < 10 ? Btn.Shield : 0) },
  {
    name: 'roll away',
    commit: 6,
    buttons: (t, _toward, away) => (t < 3 ? Btn.Shield : t === 3 ? Btn.Shield | away : 0),
  },
  {
    name: 'roll in',
    commit: 6,
    buttons: (t, toward) => (t < 3 ? Btn.Shield : t === 3 ? Btn.Shield | toward : 0),
  },
  { name: 'grab', commit: 2, buttons: (t) => (t === 0 ? Btn.Shield | Btn.Attack : 0) },
  {
    name: 'step in, grab',
    commit: 6,
    buttons: (t, toward) => (t < 4 ? toward : t === 4 ? Btn.Shield | Btn.Attack : 0),
  },
  { name: 'neutral', commit: 2, buttons: (t) => (t === 0 ? Btn.Attack : 0) },
  { name: 'side', commit: 2, buttons: (t, toward) => (t === 0 ? toward | Btn.Attack : toward) },
  { name: 'up', commit: 2, buttons: (t) => (t === 0 ? Btn.Up | Btn.Attack : 0) },
  { name: 'special', commit: 2, buttons: (t, toward) => (t === 0 ? toward | Btn.Special : toward) },
  {
    name: 'step in, side',
    commit: 8,
    buttons: (t, toward) => (t === 6 ? toward | Btn.Attack : toward),
  },
  {
    name: 'step in, neutral',
    commit: 6,
    buttons: (t, toward) => (t < 4 ? toward : t === 4 ? Btn.Attack : 0),
  },
  {
    name: 'hop, air attack',
    commit: 8,
    buttons: (t, toward) => toward | (t === 0 ? Btn.Jump : t === 6 ? Btn.Attack : 0),
  },
  {
    name: 'jump, up attack',
    commit: 8,
    buttons: (t, toward) =>
      t === 6 ? Btn.Up | Btn.Jump | Btn.Attack : toward | (t < 10 ? Btn.Jump : 0),
  },
];

/** How bad it is to be away from solid ground, in score points. */
function offStage(f: FighterState, cfg: MatchConfig): number {
  let gap = Infinity;
  let top = 0;
  for (const s of cfg.stage.solids) {
    const g = f.x < s.left ? s.left - f.x : f.x > s.right ? f.x - s.right : 0;
    if (g < gap) {
      gap = g;
      top = s.top;
    }
  }
  if (gap === 0 && f.y <= top) return 0;
  return (gap / FP) * 1.5 + (Math.max(0, f.y - top) / FP) * 2.5;
}

/**
 * Make a bot for one player. Call it each tick to get its buttons.
 * @param mistakes out of 100, how often the bot does something careless
 *   instead of its best idea. 0 is the strongest bot.
 */
export function makeSmartBot(
  index: number,
  cfg: MatchConfig,
  rng: () => number,
  mistakes = 0,
): (s: SimState) => number {
  // The bot likes to stand about as far away as its own arms reach.
  const { neutral, side } = cfg.chars[index].moves;
  const reach =
    Math.max(neutral.hit.x + idiv(neutral.hit.w, 2), side.hit.x + idiv(side.hit.w, 2)) +
    idiv(cfg.chars[1 - index].bodyW, 2);

  let plan = PLANS[0];
  let age = 0;
  let toward: number = Btn.Right;
  let away: number = Btn.Left;

  function score(start: SimState, end: SimState): number {
    const me0 = start.fighters[index];
    const foe0 = start.fighters[1 - index];
    const me = end.fighters[index];
    const foe = end.fighters[1 - index];
    let total = 0;
    // Damage counts for nothing once a stock is lost, so score stocks apart.
    if (foe.stocks < foe0.stocks) total += 4000;
    else total += foe.damage - foe0.damage;
    if (me.stocks < me0.stocks) total -= 6000;
    else total -= (me.damage - me0.damage) * 1.1;
    total -= offStage(me, cfg) * 3;
    total += offStage(foe, cfg);
    total -= (Math.abs(Math.abs(foe.x - me.x) - reach) / FP) * 0.25;
    total -= Math.max(0, me0.shield - me.shield) * 0.05;
    // Launching a damaged opponent matters more than the damage alone.
    if (foe.action === Action.Hitstun) {
      total += ((Math.abs(foe.vx) + Math.abs(foe.vy)) / FP) * (foe.damage / 400);
    }
    return total + (rng() % 16) * 0.4;
  }

  function choose(s: SimState): void {
    const me = s.fighters[index];
    const foe = s.fighters[1 - index];
    toward = foe.x >= me.x ? Btn.Right : Btn.Left;
    away = toward === Btn.Right ? Btn.Left : Btn.Right;
    // Assume the opponent keeps moving and shielding the way they are now.
    const foeHeld = foe.prevButtons & (Btn.Left | Btn.Right | Btn.Shield);

    let best = PLANS[0];
    let bestScore = -Infinity;
    for (const candidate of PLANS) {
      const future = cloneState(s);
      for (let t = 0; t < HORIZON && future.winner === Winner.None; t++) {
        const mine = candidate.buttons(t, toward, away);
        step(future, index === 0 ? [mine, foeHeld] : [foeHeld, mine], cfg);
      }
      const value = score(s, future);
      if (value > bestScore) {
        bestScore = value;
        best = candidate;
      }
    }
    // A careless moment: just drift toward the opponent, or stand still.
    if (mistakes > 0 && rng() % 100 < mistakes) best = PLANS[rng() % 2];
    plan = best;
    age = 0;
  }

  return (s) => {
    const me = s.fighters[index];
    if (me.action === Action.Dead || me.action === Action.Hitstun) {
      age = HORIZON;
      return 0;
    }
    const canAct = me.action === Action.Free || me.action === Action.Shield;
    if (s.hitstop === 0 && ((canAct && age >= plan.commit) || age >= HORIZON)) choose(s);
    const out = plan.buttons(age, toward, away);
    if (s.hitstop === 0) age++;
    return out;
  };
}

/** Play one match between two thinking bots and return the final state. */
export function playSmartMatch(cfg: MatchConfig, seed: number): SimState {
  const s = createState(cfg);
  const rng = makeRng(seed);
  const bots = [makeSmartBot(0, cfg, rng), makeSmartBot(1, cfg, rng)];
  while (s.winner === Winner.None && s.tick < MAX_MATCH_TICKS) {
    step(s, [bots[0](s), bots[1](s)], cfg);
  }
  return s;
}
