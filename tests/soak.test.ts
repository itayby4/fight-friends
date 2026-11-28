// Button mashing with every fighter on every stage. Nothing here checks who
// wins; it checks that the fight never breaks: no crash, no fractions, no
// fighter lost outside the world, and the same mashing always ends the same.

import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/balance/bot';
import { roster } from '../src/game/roster';
import { stages } from '../src/game/stages';
import { BTN_MASK } from '../src/sim/input';
import { createState, hashState, MATCH_TICKS, step, type MatchConfig } from '../src/sim/sim';
import { Winner, type SimState } from '../src/sim/types';

function mash(cfg: MatchConfig, seed: number): SimState {
  const s = createState(cfg);
  const rng = makeRng(seed);
  let held = [0, 0];
  for (let t = 0; t < MATCH_TICKS + 10 && s.winner === Winner.None; t++) {
    if (t % 4 === 0) held = [rng() & BTN_MASK, rng() & BTN_MASK];
    step(s, held, cfg);
  }
  return s;
}

describe('button mashing', () => {
  it('never breaks the fight, with any fighter on any stage', () => {
    let seed = 1;
    for (let a = 0; a < roster.length; a++) {
      const b = (a + 1 + (a % 3)) % roster.length;
      for (const stage of stages) {
        const cfg: MatchConfig = { stage: stage.def, chars: [roster[a], roster[b]] };
        const s = mash(cfg, seed++);
        // Every match ends: by knock-outs, or by the clock.
        expect(s.winner).not.toBe(Winner.None);
        for (const f of s.fighters) {
          for (const value of Object.values(f)) {
            if (typeof value === 'number') expect(Number.isInteger(value)).toBe(true);
          }
          // Nobody may drift far outside the world without being knocked out.
          expect(Math.abs(f.x)).toBeLessThan(stage.def.blast.right * 2);
          expect(f.stocks).toBeGreaterThanOrEqual(0);
          expect(f.damage).toBeGreaterThanOrEqual(0);
        }
        expect(s.projectiles.length).toBeLessThanOrEqual(2);
      }
    }
  });

  it('gives the same result when repeated', () => {
    const cfg: MatchConfig = { stage: stages[2].def, chars: [roster[1], roster[roster.length - 1]] };
    expect(hashState(mash(cfg, 99))).toBe(hashState(mash(cfg, 99)));
  });
});
