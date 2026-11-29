// The combo counter: how many hits in a row a fighter has landed, and how
// much damage the combo did. It is shown beside the attacker's panel and
// stays up for a moment after the combo ends.
//
// It is worked out from the hit events the fight already sends and from the
// victim's own combo count, so it never changes the fight.

import type { SimEvent, SimState } from '../sim/types';

interface Combo {
  attacker: number;
  victim: number;
  hits: number;
  /** Tenths of a percent. */
  damage: number;
  /** Ticks left on screen after the combo ended, or -1 while it is going. */
  linger: number;
  /** Ticks since the last hit, for the pop when a hit lands. */
  sinceHit: number;
}

const combos: Combo[] = [];

const LINGER = 60;

/** Words for long combos. */
const WORDS: [number, string][] = [
  [7, 'JUNK KING!'],
  [5, 'FUNKY!'],
  [3, 'NICE!'],
];

export function clearCombos(): void {
  combos.length = 0;
}

/** Who landed a hit, or -1 when nobody did (an item going off by itself). */
function attackerOf(e: SimEvent): number {
  return e.attacker ?? -1;
}

/** Update the counters after one tick of the fight. */
export function trackCombos(events: readonly SimEvent[], s: SimState): void {
  for (const e of events) {
    if (e.type !== 'hit') continue;
    const attacker = attackerOf(e);
    // A bomb that hurts its own thrower, or a hit with nobody to credit.
    if (attacker === e.player || attacker < 0 || attacker >= s.fighters.length) continue;
    let combo = combos.find((c) => c.victim === e.player && c.linger < 0);
    if (!combo || combo.attacker !== attacker) {
      if (combo) combo.linger = LINGER;
      combo = { attacker, victim: e.player, hits: 0, damage: 0, linger: -1, sinceHit: 0 };
      combos.push(combo);
    }
    combo.hits = Math.max(combo.hits + 1, s.fighters[e.player]?.combo ?? 0);
    combo.damage += e.power;
    combo.sinceHit = 0;
  }
  for (const c of combos) {
    c.sinceHit++;
    if (c.linger < 0) {
      // The fight ends a combo when the victim has been free long enough.
      if ((s.fighters[c.victim]?.combo ?? 0) === 0) c.linger = LINGER;
    } else {
      c.linger--;
    }
  }
  for (let i = combos.length - 1; i >= 0; i--) {
    const c = combos[i];
    // A single hit is not a combo, so it leaves at once.
    if (c.linger === 0 || (c.linger >= 0 && c.hits < 2)) combos.splice(i, 1);
  }
}

/** The combos worth showing, with the text and size to show them at. */
export function visibleCombos(): { attacker: number; hits: number; damage: number; word: string; pop: number; fade: number }[] {
  return combos
    .filter((c) => c.hits >= 2)
    .map((c) => ({
      attacker: c.attacker,
      hits: c.hits,
      damage: c.damage,
      word: WORDS.find(([at]) => c.hits >= at)?.[1] ?? '',
      // A hit makes the number jump, then it settles.
      pop: Math.max(0, 1 - c.sinceHit / 8),
      fade: c.linger < 0 ? 1 : Math.min(1, c.linger / 20),
    }));
}
