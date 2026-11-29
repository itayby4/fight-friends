// Items: they drop from the fight's own random numbers (so the same seed
// gives the same match), and each one does what it says.

import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/balance/bot';
import { roster, scrapper, zippy } from '../src/game/roster';
import { stages } from '../src/game/stages';
import { junkyard } from '../src/game/stages/junkyard';
import { fromPx } from '../src/sim/fixed';
import { Btn, BTN_MASK } from '../src/sim/input';
import {
  BAT_SWINGS,
  BOMB_FUSE,
  cloneState,
  createState,
  FOOD_HEAL,
  hashState,
  ItemKind,
  MATCH_TICKS,
  step,
  type MatchConfig,
} from '../src/sim/sim';
import { Action, MoveSlot, Winner, type Item, type SimState } from '../src/sim/types';

const cfg: MatchConfig = { stage: junkyard, chars: [scrapper, zippy], items: true, seed: 1234 };

function run(s: SimState, ticks: number, inputs: readonly number[] = [0, 0], c = cfg): void {
  for (let i = 0; i < ticks; i++) step(s, inputs, c);
}

/** An item lying on the ground right at player 1's feet. */
function itemAtFeet(s: SimState, kind: number): Item {
  const f = s.fighters[0];
  const item: Item = { kind, x: f.x, y: f.y, vx: 0, vy: 0, grounded: true, fuse: BOMB_FUSE, owner: -1, safe: 0 };
  s.items.push(item);
  return item;
}

describe('items', () => {
  it('drop by themselves only when items are on', () => {
    const on = createState(cfg);
    run(on, 700);
    expect(on.items.length).toBeGreaterThan(0);
    const offCfg = { ...cfg, items: false };
    const off = createState(offCfg);
    run(off, 700, [0, 0], offCfg);
    expect(off.items.length).toBe(0);
  });

  it('the same seed gives the same drops, a different seed different ones', () => {
    const a = createState(cfg);
    const b = createState(cfg);
    const c = createState({ ...cfg, seed: 99 });
    run(a, 2000);
    run(b, 2000);
    run(c, 2000, [0, 0], { ...cfg, seed: 99 });
    expect(hashState(a)).toBe(hashState(b));
    expect(a.items.map((i) => i.x)).not.toEqual(c.items.map((i) => i.x));
  });

  it('food heals when walked into', () => {
    const s = createState(cfg);
    s.fighters[0].damage = 400;
    itemAtFeet(s, ItemKind.Food);
    run(s, 1);
    expect(s.fighters[0].damage).toBe(400 - FOOD_HEAL);
    expect(s.items.length).toBe(0);
  });

  it('a bat makes the next ground attacks big swings', () => {
    const s = createState(cfg);
    const f = s.fighters[0];
    itemAtFeet(s, ItemKind.Bat);
    run(s, 1);
    expect(f.bat).toBe(BAT_SWINGS);
    run(s, 1, [Btn.Attack, 0]);
    expect(f.move).toBe(MoveSlot.Bat);
    expect(f.bat).toBe(BAT_SWINGS - 1);
  });

  it('a bomb is thrown with attack and explodes on whoever it touches', () => {
    const s = createState(cfg);
    const [a, v] = s.fighters;
    itemAtFeet(s, ItemKind.Bomb);
    run(s, 1);
    expect(a.bomb).toBeGreaterThan(0);
    v.x = a.x + fromPx(60);
    run(s, 1, [Btn.Attack, 0]);
    expect(a.move).toBe(MoveSlot.Toss);
    let t = 0;
    while (v.damage === 0 && t++ < 60) run(s, 1);
    expect(v.damage).toBeGreaterThan(0);
    expect(a.damage).toBe(0);
    expect(a.bomb).toBe(0);
  });

  it('a bomb held too long explodes in the holder\'s hands', () => {
    const s = createState(cfg);
    const a = s.fighters[0];
    itemAtFeet(s, ItemKind.Bomb).fuse = 20;
    run(s, 1);
    run(s, 30);
    expect(a.damage).toBeGreaterThan(0);
    expect(a.bomb).toBe(0);
  });

  it('being hit drops a held bomb, still lit', () => {
    const s = createState(cfg);
    const [a, v] = s.fighters;
    v.bomb = 200;
    v.x = a.x + fromPx(24);
    run(s, 1, [Btn.Attack, 0]);
    run(s, 8);
    expect(v.action).toBe(Action.Hitstun);
    expect(v.bomb).toBe(0);
    expect(s.items.some((i) => i.kind === ItemKind.Bomb)).toBe(true);
  });

  it('copies of a fight with items stay exact (for rollback)', () => {
    const s = createState(cfg);
    run(s, 900);
    const copy = cloneState(s);
    run(s, 300, [Btn.Right | Btn.Attack, Btn.Left]);
    run(copy, 300, [Btn.Right | Btn.Attack, Btn.Left]);
    expect(hashState(copy)).toBe(hashState(s));
    copy.items.push({ kind: 0, x: 0, y: 0, vx: 0, vy: 0, grounded: true, fuse: 1, owner: -1, safe: 0 });
    expect(hashState(copy)).not.toBe(hashState(s));
  });

  it('button mashing with items and four fighters never breaks the fight', () => {
    for (const stage of stages) {
      const c: MatchConfig = { stage: stage.def, chars: roster.slice(0, 4), items: true, seed: 7 };
      const s = createState(c);
      const rng = makeRng(3);
      let held = [0, 0, 0, 0];
      for (let t = 0; t < MATCH_TICKS + 10 && s.winner === Winner.None; t++) {
        if (t % 4 === 0) held = held.map(() => rng() & BTN_MASK);
        step(s, held, c);
      }
      expect(s.winner).not.toBe(Winner.None);
      for (const it of s.items) expect(Number.isInteger(it.x) && Number.isInteger(it.y)).toBe(true);
    }
  });
});
