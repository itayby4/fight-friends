// Matches with three or four fighters: everyone can hit everyone, the last
// one standing wins, and the fight stays exact.

import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/balance/bot';
import { playSmartMatch } from '../src/balance/smartbot';
import { roster, scrapper, zippy } from '../src/game/roster';
import { stages } from '../src/game/stages';
import { junkyard } from '../src/game/stages/junkyard';
import { fromPx } from '../src/sim/fixed';
import { Btn, BTN_MASK } from '../src/sim/input';
import { createState, hashState, MATCH_TICKS, placings, step, type MatchConfig } from '../src/sim/sim';
import { Action, Winner, type SimState } from '../src/sim/types';

function mash(cfg: MatchConfig, seed: number): SimState {
  const s = createState(cfg);
  const rng = makeRng(seed);
  let held = cfg.chars.map(() => 0);
  for (let t = 0; t < MATCH_TICKS + 10 && s.winner === Winner.None; t++) {
    if (t % 4 === 0) held = held.map(() => rng() & BTN_MASK);
    step(s, held, cfg);
  }
  return s;
}

describe('three and four fighters', () => {
  it('start on their own spots, facing in turn', () => {
    const cfg: MatchConfig = { stage: junkyard, chars: [scrapper, zippy, zippy, scrapper] };
    const s = createState(cfg);
    expect(s.fighters.map((f) => f.facing)).toEqual([1, -1, 1, -1]);
    expect(new Set(s.fighters.map((f) => f.x)).size).toBe(4);
  });

  it('refuses too many fighters, or a stage without enough start points', () => {
    expect(() => createState({ stage: junkyard, chars: [scrapper, zippy, zippy, zippy, zippy] })).toThrow();
    const small = { ...junkyard, spawns: junkyard.spawns.slice(0, 2) };
    expect(() => createState({ stage: small, chars: [scrapper, zippy, zippy] })).toThrow(/start point/);
  });

  it('one swing hits every fighter in front of it', () => {
    const cfg: MatchConfig = { stage: junkyard, chars: [scrapper, zippy, zippy] };
    const s = createState(cfg);
    const [a, v1, v2] = s.fighters;
    for (const v of [v1, v2]) {
      v.x = a.x + fromPx(24);
      v.y = a.y;
    }
    for (let t = 0; t < 10; t++) step(s, [Btn.Attack, 0, 0], cfg);
    expect(v1.damage).toBeGreaterThan(0);
    expect(v2.damage).toBe(v1.damage);
    expect(a.hitMask).toBe((1 << 1) | (1 << 2));
  });

  it('a shot hits the first fighter in its way, whoever that is', () => {
    const cfg: MatchConfig = { stage: junkyard, chars: [zippy, scrapper, scrapper] };
    const s = createState(cfg);
    const [shooter, far, near] = s.fighters;
    shooter.facing = 1;
    near.x = shooter.x + fromPx(50);
    far.x = shooter.x + fromPx(140);
    near.y = far.y = shooter.y;
    for (let t = 0; t < 60; t++) step(s, [t === 0 ? Btn.Special : 0, 0, 0], cfg);
    expect(near.damage).toBeGreaterThan(0);
    expect(far.damage).toBe(0);
  });

  it('the last one standing wins, and places follow who lasted longest', () => {
    const cfg: MatchConfig = { stage: junkyard, chars: [scrapper, zippy, zippy, scrapper] };
    const s = createState(cfg);
    const fall = (i: number) => {
      s.fighters[i].stocks = 1;
      s.fighters[i].y = junkyard.blast.bottom + fromPx(10);
      step(s, [0, 0, 0, 0], cfg);
    };
    fall(2);
    expect(s.winner).toBe(Winner.None);
    fall(0);
    expect(s.winner).toBe(Winner.None);
    fall(3);
    expect(s.winner).toBe(1);
    expect(placings(s)).toEqual([3, 1, 4, 2]);
  });

  it('when time is up, most stocks wins, and a tie at the top is a draw', () => {
    const cfg: MatchConfig = { stage: junkyard, chars: [scrapper, zippy, zippy] };
    const timeUp = (setUp: (s: SimState) => void) => {
      const s = createState(cfg);
      setUp(s);
      s.tick = MATCH_TICKS - 1;
      step(s, [0, 0, 0], cfg);
      return s.winner;
    };
    expect(timeUp((s) => (s.fighters[0].stocks = 2))).toBe(Winner.Draw);
    expect(timeUp((s) => ((s.fighters[0].stocks = 2), (s.fighters[1].stocks = 2)))).toBe(2);
    expect(timeUp((s) => (s.fighters[2].damage = 50))).toBe(Winner.Draw);
    expect(timeUp((s) => ((s.fighters[0].damage = 50), (s.fighters[1].damage = 60)))).toBe(2);
  });

  it('button mashing with four fighters never breaks the fight, and is exact', () => {
    let seed = 5;
    for (const stage of stages) {
      const chars = [0, 1, 2, 3].map((k) => roster[(seed + k * 2) % roster.length]);
      const cfg: MatchConfig = { stage: stage.def, chars };
      const a = mash(cfg, seed);
      const b = mash(cfg, seed);
      seed++;
      expect(a.winner).not.toBe(Winner.None);
      expect(hashState(a)).toBe(hashState(b));
      for (const f of a.fighters) {
        for (const value of Object.values(f)) {
          if (typeof value === 'number') expect(Number.isInteger(value)).toBe(true);
        }
        expect(f.action === Action.Dead || Math.abs(f.x) < stage.def.blast.right * 2).toBe(true);
      }
      expect(a.projectiles.length).toBeLessThanOrEqual(4);
    }
  });
});

describe('computer players in a four-way fight', () => {
  it('play a whole match to a winner, each picking on the nearest opponent', () => {
    const cfg: MatchConfig = { stage: stages[0].def, chars: roster.slice(0, 4) };
    const s = playSmartMatch(cfg, 21);
    expect(s.winner).not.toBe(Winner.None);
    const places = placings(s);
    expect([...places].sort()).toEqual([1, 2, 3, 4]);
    expect(places[s.winner]).toBe(1);
  }, 120_000);
});
