import { describe, expect, it } from 'vitest';
import scrapperJson from '../characters/builtin/scrapper/character.json';
import { junkyard } from '../src/game/stages/junkyard';
import { scrapper, zippy } from '../src/game/roster';
import { BUDGET, CharacterError, loadCharacter, STAT_NAMES } from '../src/sim/character';
import { fromPx, idiv } from '../src/sim/fixed';
import { Btn, BTN_MASK } from '../src/sim/input';
import {
  applyHit,
  cloneState,
  createState,
  hashState,
  INVULN_TICKS,
  MATCH_TICKS,
  RESPAWN_TICKS,
  step,
  STOCKS,
  type Hit,
  type MatchConfig,
} from '../src/sim/sim';
import { Action, Winner, type SimState } from '../src/sim/types';

const cfg: MatchConfig = { stage: junkyard, chars: [scrapper, zippy] };
const FLOOR = junkyard.solids[0].top;
const NONE = [0, 0];

function run(s: SimState, ticks: number, inputs: readonly number[] = NONE): void {
  for (let i = 0; i < ticks; i++) step(s, inputs, cfg);
}

/** A repeatable stream of "random" button presses. */
function inputStream(seed: number): () => number[] {
  let state = seed >>> 0;
  let held = [0, 0];
  let count = 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 16) & BTN_MASK;
  };
  return () => {
    // Change buttons every few ticks, like a real player would.
    if (count++ % 6 === 0) held = [next(), next()];
    return held;
  };
}

describe('characters', () => {
  it('built-in characters spend exactly the budget', () => {
    for (const c of [scrapper, zippy]) {
      const total = STAT_NAMES.reduce((sum, name) => sum + c.stats[name], 0);
      expect(total).toBe(BUDGET);
    }
  });

  it('rejects a character that spends more than the budget', () => {
    const cheat = structuredClone(scrapperJson);
    cheat.stats.power = 40;
    expect(() => loadCharacter(cheat)).toThrow(CharacterError);
    expect(() => loadCharacter(cheat)).toThrow(/budget is 100/);
  });

  it('rejects values outside the allowed range', () => {
    const cheat = structuredClone(scrapperJson);
    cheat.moves.neutral.damage = 999;
    expect(() => loadCharacter(cheat)).toThrow(/moves\.neutral\.damage/);
  });

  it('rejects things that are not a character', () => {
    expect(() => loadCharacter(null)).toThrow(CharacterError);
    expect(() => loadCharacter({ format: 2 })).toThrow(CharacterError);
  });
});

describe('movement', () => {
  it('a falling fighter lands on the floor', () => {
    const s = createState(cfg);
    const f = s.fighters[0];
    f.y = FLOOR - fromPx(40);
    f.grounded = false;
    run(s, 60);
    expect(f.grounded).toBe(true);
    expect(f.y).toBe(FLOOR);
  });

  it('a falling fighter lands on a thin platform', () => {
    const s = createState(cfg);
    const f = s.fighters[0];
    const p = junkyard.platforms[0];
    f.x = idiv(p.x1 + p.x2, 2);
    f.y = p.y - fromPx(30);
    f.grounded = false;
    run(s, 60);
    expect(f.grounded).toBe(true);
    expect(f.y).toBe(p.y);
  });

  it('holding down drops through a thin platform', () => {
    const s = createState(cfg);
    const f = s.fighters[0];
    const p = junkyard.platforms[0];
    f.x = idiv(p.x1 + p.x2, 2);
    f.y = p.y;
    run(s, 60, [Btn.Down, 0]);
    expect(f.y).toBe(FLOOR);
  });

  it('running moves the fighter and jumping leaves the ground', () => {
    const s = createState(cfg);
    const f = s.fighters[0];
    const startX = f.x;
    run(s, 20, [Btn.Right, 0]);
    expect(f.x).toBeGreaterThan(startX);
    run(s, 1, [Btn.Jump, 0]);
    expect(f.grounded).toBe(false);
    expect(f.vy).toBeLessThan(0);
  });

  it('two fighters standing in the same spot slide apart', () => {
    const s = createState(cfg);
    const [a, b] = s.fighters;
    b.x = a.x;
    run(s, 40);
    const room = idiv((scrapper.bodyW + zippy.bodyW) * 3, 10);
    expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(room);
    expect(a.x).toBeLessThan(b.x);
    const settled = [a.x, b.x];
    run(s, 20);
    expect([a.x, b.x]).toEqual(settled);
  });

  it('holding jump goes higher than tapping it', () => {
    const peak = (holdTicks: number) => {
      const s = createState(cfg);
      const f = s.fighters[0];
      let highest = f.y;
      for (let t = 0; t < 80; t++) {
        step(s, [t < holdTicks ? Btn.Jump : 0, 0], cfg);
        highest = Math.min(highest, f.y);
      }
      return FLOOR - highest;
    };
    expect(peak(30)).toBeGreaterThan(peak(1) * 2);
  });

  it('a fighter with a lot of jump gets a second air jump', () => {
    expect(scrapper.airJumps).toBe(1);
    expect(zippy.airJumps).toBe(2);
  });

  it('a fighter gets one extra jump in the air', () => {
    const s = createState(cfg);
    const f = s.fighters[0];
    run(s, 1, [Btn.Jump, 0]);
    run(s, 10);
    run(s, 1, [Btn.Jump, 0]);
    expect(f.vy).toBeLessThan(0);
    expect(f.airJumps).toBe(0);
    run(s, 10);
    const before = f.vy;
    run(s, 1, [Btn.Jump, 0]);
    expect(f.vy).toBeGreaterThan(before);
  });
});

describe('fighting', () => {
  it('an attack adds damage, knockback and hitstun', () => {
    const s = createState(cfg);
    const [a, v] = s.fighters;
    v.x = a.x + fromPx(24);
    run(s, 1, [Btn.Attack, 0]);
    run(s, 9, [Btn.Attack, 0]);
    const move = scrapper.moves.neutral;
    expect(v.damage).toBe(idiv(move.damage * scrapper.powerMult, 100));
    expect(v.action).toBe(Action.Hitstun);
    expect(v.vx).toBeGreaterThan(0);
    expect(a.hitMask).toBe(1 << 1);
  });

  it('an attack that is out of reach does nothing', () => {
    const s = createState(cfg);
    run(s, 30, [Btn.Attack, 0]);
    expect(s.fighters[1].damage).toBe(0);
  });

  it('a projectile flies forward and hits', () => {
    const s = createState(cfg);
    const [v, a] = s.fighters;
    // Player 2 (Zippy) faces left toward player 1.
    run(s, 1, [0, Btn.Special]);
    run(s, 60);
    expect(v.damage).toBeGreaterThan(0);
    expect(s.projectiles.length).toBe(0);
    expect(a.damage).toBe(0);
  });

  it('landing does not cut an air attack short', () => {
    const s = createState(cfg);
    const f = s.fighters[0];
    // A short hop, then an air attack that is still running when the feet land.
    run(s, 1, [Btn.Jump, 0]);
    run(s, 3);
    run(s, 1, [Btn.Attack, 0]);
    expect(f.action).toBe(Action.Attack);
    let landedDuringMove = false;
    for (let i = 0; i < 60 && f.action === Action.Attack; i++) {
      run(s, 1);
      if (f.grounded && f.action === Action.Attack) landedDuringMove = true;
    }
    expect(landedDuringMove).toBe(true);
  });

  it('a fighter can have only one shot flying at a time', () => {
    const s = createState(cfg);
    const shooter = s.fighters[1];
    shooter.x = junkyard.solids[0].right - fromPx(20);
    s.fighters[0].x = junkyard.solids[0].left + fromPx(20);
    let most = 0;
    for (let i = 0; i < 120; i++) {
      // Mash the special button as fast as it can be pressed.
      step(s, [0, i % 2 === 0 ? Btn.Special : 0], cfg);
      most = Math.max(most, s.projectiles.length);
    }
    expect(most).toBe(1);
  });

  it('later hits in a combo do less damage', () => {
    const s = createState(cfg);
    const v = s.fighters[1];
    const hit: Hit = { damage: 100, kbBase: 0, kbGrowth: 0, dirX: 100, dirY: 0, powerMult: 100 };
    const gains: number[] = [];
    for (let i = 0; i < 5; i++) {
      const before = v.damage;
      applyHit(v, zippy, hit);
      gains.push(v.damage - before);
    }
    expect(gains[0]).toBe(100);
    expect(gains[4]).toBeLessThan(gains[0]);
    for (let i = 1; i < gains.length; i++) expect(gains[i]).toBeLessThan(gains[i - 1]);
  });

  it('hitstun gets shorter during a combo', () => {
    const s = createState(cfg);
    const v = s.fighters[1];
    const hit: Hit = { damage: 10, kbBase: 1024, kbGrowth: 0, dirX: 100, dirY: 0, powerMult: 100 };
    applyHit(v, zippy, hit);
    const first = v.timer;
    applyHit(v, zippy, hit);
    applyHit(v, zippy, hit);
    expect(v.timer).toBeLessThan(first);
  });

  it('a heavy fighter is knocked back less than a light one', () => {
    const s = createState(cfg);
    const [heavy, light] = s.fighters;
    const hit: Hit = { damage: 100, kbBase: 1024, kbGrowth: 512, dirX: 100, dirY: 0, powerMult: 100 };
    applyHit(heavy, scrapper, hit);
    applyHit(light, zippy, hit);
    expect(heavy.vx).toBeLessThan(light.vx);
  });
});

describe('knock-outs', () => {
  it('leaving the blast zone costs a stock, then the fighter respawns', () => {
    const s = createState(cfg);
    const f = s.fighters[0];
    f.x = junkyard.blast.right + 1;
    f.grounded = false;
    run(s, 1);
    expect(f.stocks).toBe(STOCKS - 1);
    expect(f.action).toBe(Action.Dead);
    run(s, RESPAWN_TICKS);
    expect(f.action).toBe(Action.Free);
    expect(f.damage).toBe(0);
    expect(f.invuln).toBe(INVULN_TICKS);
    expect(s.winner).toBe(Winner.None);
  });

  it('losing the last stock ends the match', () => {
    const s = createState(cfg);
    const f = s.fighters[0];
    f.stocks = 1;
    f.y = junkyard.blast.bottom + 1;
    f.grounded = false;
    run(s, 1);
    expect(s.winner).toBe(Winner.P2);
    const tick = s.tick;
    run(s, 10);
    expect(s.tick).toBe(tick);
  });
});

describe('match timer', () => {
  const timeUp = (change: (s: SimState) => void) => {
    const s = createState(cfg);
    s.tick = MATCH_TICKS - 1;
    change(s);
    run(s, 1);
    return s.winner;
  };

  it('does not end the match early', () => {
    const s = createState(cfg);
    s.tick = MATCH_TICKS - 5;
    run(s, 2);
    expect(s.winner).toBe(Winner.None);
  });

  it('when time is up, more stocks wins', () => {
    expect(timeUp((s) => (s.fighters[1].stocks = 2))).toBe(Winner.P1);
    expect(timeUp((s) => (s.fighters[0].stocks = 1))).toBe(Winner.P2);
  });

  it('with equal stocks, less damage wins', () => {
    expect(timeUp((s) => (s.fighters[0].damage = 300))).toBe(Winner.P2);
    expect(timeUp((s) => (s.fighters[1].damage = 10))).toBe(Winner.P1);
  });

  it('with everything equal, it is a draw', () => {
    expect(timeUp(() => {})).toBe(Winner.Draw);
  });
});

describe('determinism', () => {
  it('the same inputs always give the same fight', () => {
    const play = () => {
      const s = createState(cfg);
      const next = inputStream(12345);
      for (let i = 0; i < 3600; i++) step(s, next(), cfg);
      return s;
    };
    const first = play();
    const second = play();
    expect(hashState(first)).toBe(hashState(second));
    expect(first).toEqual(second);
    // Make sure the fight really happened.
    expect(first.tick).toBeGreaterThan(600);
    expect(first.fighters[0].damage + first.fighters[1].damage + (2 * STOCKS - first.fighters[0].stocks - first.fighters[1].stocks)).toBeGreaterThan(0);
  });

  it('a copied state continues exactly like the original', () => {
    const s = createState(cfg);
    const next = inputStream(777);
    for (let i = 0; i < 500; i++) step(s, next(), cfg);
    const copy = cloneState(s);
    const later: number[][] = [];
    for (let i = 0; i < 500; i++) later.push(next());
    for (const inputs of later) step(s, inputs, cfg);
    for (const inputs of later) step(copy, inputs, cfg);
    expect(hashState(copy)).toBe(hashState(s));
  });

  it('every number in the state stays a whole number', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const s = createState(cfg);
      const next = inputStream(seed);
      for (let i = 0; i < 3000; i++) step(s, next(), cfg);
      for (const f of s.fighters) {
        for (const value of Object.values(f)) {
          if (typeof value === 'number') expect(Number.isInteger(value)).toBe(true);
        }
      }
    }
  });
});
