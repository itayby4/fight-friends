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
import { cloneState, createState, ledgesOf, METER_MAX, step, type MatchConfig } from '../sim/sim';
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
  { name: 'down', commit: 2, buttons: (t) => (t === 0 ? Btn.Down | Btn.Attack : 0) },
  {
    // Run flat out first, so the attack is a dash attack.
    name: 'dash attack',
    commit: 10,
    buttons: (t, toward) => (t === 8 ? toward | Btn.Attack : toward),
  },
  {
    name: 'jump, down attack',
    commit: 10,
    buttons: (t, toward) => (t === 12 ? Btn.Down | Btn.Attack : toward | (t < 8 ? Btn.Jump : 0)),
  },
];

/** The super, considered only when the meter is full. */
const SUPER_PLAN: Plan = {
  name: 'super',
  commit: 2,
  buttons: (t, toward) => (t === 0 ? toward | Btn.Attack | Btn.Special : toward),
};

/** What to do right after an attack hits: cancel it into another, or not. */
const CHAIN_PLANS: Plan[] = [
  { name: 'let it end', commit: 1, buttons: () => 0 },
  { name: 'chain neutral', commit: 1, buttons: (t) => (t === 0 ? Btn.Attack : 0) },
  { name: 'chain side', commit: 1, buttons: (t, toward) => (t === 0 ? toward | Btn.Attack : 0) },
  { name: 'chain up', commit: 1, buttons: (t) => (t === 0 ? Btn.Up | Btn.Attack : 0) },
  { name: 'chain down', commit: 1, buttons: (t) => (t === 0 ? Btn.Down | Btn.Attack : 0) },
  { name: 'chain special', commit: 1, buttons: (t, toward) => (t === 0 ? toward | Btn.Special : 0) },
];

/** The nearest opponent who is still in the fight, or -1. */
export function nearestFoe(s: SimState, index: number): number {
  const me = s.fighters[index];
  let best = -1;
  let bestDist = Infinity;
  s.fighters.forEach((f, i) => {
    if (i === index || f.action === Action.Dead || f.stocks <= 0) return;
    const d = Math.abs(f.x - me.x) + Math.abs(f.y - me.y);
    if (d < bestDist) {
      best = i;
      bestDist = d;
    }
  });
  return best;
}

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
  const arm = Math.max(neutral.hit.x + idiv(neutral.hit.w, 2), side.hit.x + idiv(side.hit.w, 2));
  let target = index === 0 ? 1 : 0;
  const reachTo = (foe: number) => arm + idiv(cfg.chars[foe].bodyW, 2);

  let plan = PLANS[0];
  let age = 0;
  let toward: number = Btn.Right;
  let away: number = Btn.Left;

  function score(start: SimState, end: SimState): number {
    const me0 = start.fighters[index];
    const me = end.fighters[index];
    let total = 0;
    // Every opponent counts; the one being fought counts for spacing.
    for (let i = 0; i < end.fighters.length; i++) {
      if (i === index) continue;
      const foe0 = start.fighters[i];
      const foe = end.fighters[i];
      // Damage counts for nothing once a stock is lost, so score stocks apart.
      if (foe.stocks < foe0.stocks) total += 4000;
      else total += foe.damage - foe0.damage;
      total += offStage(foe, cfg);
      // Launching a damaged opponent matters more than the damage alone.
      if (foe.action === Action.Hitstun) {
        total += ((Math.abs(foe.vx) + Math.abs(foe.vy)) / FP) * (foe.damage / 400);
      }
    }
    if (me.stocks < me0.stocks) total -= 6000;
    else total -= (me.damage - me0.damage) * 1.1;
    total -= offStage(me, cfg) * 3;
    const foe = end.fighters[target];
    if (foe) total -= (Math.abs(Math.abs(foe.x - me.x) - reachTo(target)) / FP) * 0.25;
    total -= Math.max(0, me0.shield - me.shield) * 0.05;
    // Some meter for later is worth a little.
    total += (me.meter - me0.meter) * 0.1;
    return total + (rng() % 16) * 0.4;
  }

  function choose(s: SimState, plans: Plan[] = PLANS): void {
    const me = s.fighters[index];
    const near = nearestFoe(s, index);
    if (near >= 0) target = near;
    const foe = s.fighters[target];
    toward = foe.x >= me.x ? Btn.Right : Btn.Left;
    if (offStage(me, cfg) > 0) {
      // Off the stage, "toward" means toward the ground, so every plan
      // (and above all the special) heads home.
      let nearest = cfg.stage.solids[0];
      let gap = Infinity;
      for (const b of cfg.stage.solids) {
        const g = Math.abs(idiv(b.left + b.right, 2) - me.x);
        if (g < gap) {
          gap = g;
          nearest = b;
        }
      }
      toward = idiv(nearest.left + nearest.right, 2) >= me.x ? Btn.Right : Btn.Left;
    }
    away = toward === Btn.Right ? Btn.Left : Btn.Right;
    // Assume everyone else keeps moving and shielding the way they are now.
    const held = s.fighters.map((f) => f.prevButtons & (Btn.Left | Btn.Right | Btn.Shield));
    const list = plans === PLANS && me.meter >= METER_MAX ? [...PLANS, SUPER_PLAN] : plans;

    let best = list[0];
    let bestScore = -Infinity;
    for (const candidate of list) {
      const future = cloneState(s);
      const inputs = held.slice();
      // Look ahead a fixed number of ticks where the fight really moves:
      // freezes after hits and supers do not count.
      for (let t = 0, live = 0; live < HORIZON && t < HORIZON * 3 && future.winner === Winner.None; t++) {
        inputs[index] = candidate.buttons(t, toward, away);
        step(future, inputs, cfg);
        if (future.hitstop === 0 && future.superFreeze === 0) live++;
      }
      const value = score(s, future);
      if (value > bestScore) {
        bestScore = value;
        best = candidate;
      }
    }
    // A careless moment: just drift toward the opponent, or stand still.
    if (mistakes > 0 && rng() % 100 < mistakes) best = plans === PLANS ? PLANS[rng() % 2] : CHAIN_PLANS[0];
    plan = best;
    age = 0;
  }

  /** Hanging from a ledge: climb back up (sometimes by jumping), with a fresh press. */
  function onLedge(s: SimState): number {
    const me = s.fighters[index];
    const ledge = ledgesOf(cfg.stage)[me.ledge];
    if (!ledge || me.moveFrame < 9) return 0;
    const inward = ledge.side < 0 ? Btn.Right : Btn.Left;
    if (me.moveFrame % 2 === 0) return 0;
    return rng() % 4 === 0 ? Btn.Jump : inward;
  }

  /** The attack that is going on, so the chain choice is made once per attack. */
  let chainChecked = -1;

  return (s) => {
    const me = s.fighters[index];
    if (me.action === Action.Dead || me.action === Action.Hitstun) {
      age = HORIZON;
      return 0;
    }
    if (me.action === Action.Ledge) {
      age = HORIZON;
      return onLedge(s);
    }
    // Right after a hit lands: decide whether to cancel into another attack.
    const attackId = me.action === Action.Attack ? me.move * 1000 + (s.tick - me.moveFrame) : -1;
    if (me.action === Action.Attack && me.connected && chainChecked !== attackId) {
      chainChecked = attackId;
      if (mistakes === 0 || rng() % 100 >= mistakes) choose(s, CHAIN_PLANS);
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
  const bots = cfg.chars.map((_, i) => makeSmartBot(i, cfg, rng));
  while (s.winner === Winner.None && s.tick < MAX_MATCH_TICKS) {
    step(
      s,
      bots.map((bot) => bot(s)),
      cfg,
    );
  }
  return s;
}
