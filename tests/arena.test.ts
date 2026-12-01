import { describe, expect, it } from 'vitest';
import { CHALLENGES, medalFor } from '../src/arena/challenges';
import { buildLevel, LEVELS } from '../src/arena/levels';
import { cloneArena, createArena, hashArena, stepArena } from '../src/arena/sim';
import { ABtn, type ArenaConfig, type ArenaEvent, type ArenaState, type LevelDef } from '../src/arena/types';
import { heldItem } from '../src/arena/world';

const fill = (ch: string, n: number) => ch.repeat(n);
const floor: [number, number, string][] = [
  [19, 0, fill('#', 40)],
  [20, 0, fill('#', 40)],
  [21, 0, fill('#', 40)],
];

/** A flat test level with two start points and the given things on it. */
function flat(things: [number, number, string][]): LevelDef {
  return buildLevel('TEST', 'junkyard', [...floor, [18, 5, 'S'], [18, 30, 'S'], ...things]);
}

function run(s: ArenaState, cfg: ArenaConfig, ticks: number, inputs: (s: ArenaState) => number[], events?: ArenaEvent[]): void {
  for (let t = 0; t < ticks; t++) stepArena(s, cfg, inputs(s), events);
}

/** Two people on a flat level; fighter 0 is always the one on the left. */
function duel(things: [number, number, string][]): { s: ArenaState; cfg: ArenaConfig; left: number; right: number } {
  const cfg: ArenaConfig = { players: 2, bots: [0, 0], levels: [flat(things)], seed: 3 };
  const s = createArena(cfg);
  const left = s.fighters[0].x < s.fighters[1].x ? 0 : 1;
  return { s, cfg, left, right: 1 - left };
}

/** Buttons for one fighter, nothing for the other. */
function only(who: number, buttons: number): number[] {
  return who === 0 ? [buttons, 0] : [0, buttons];
}

describe('arena rules', () => {
  it('gives the same match for the same seed and buttons', () => {
    const cfg: ArenaConfig = { players: 4, bots: [0, 1, 2, 3], levels: LEVELS, seed: 42 };
    const a = createArena(cfg);
    const b = createArena(cfg);
    const buttons = (t: number) => [(t * 7) % 256, 0, 0, 0];
    for (let t = 0; t < 2500; t++) {
      stepArena(a, cfg, buttons(t));
      stepArena(b, cfg, buttons(t));
    }
    expect(hashArena(a)).toBe(hashArena(b));
    // A copy goes on exactly like the original.
    const c = cloneArena(a);
    for (let t = 0; t < 600; t++) {
      stepArena(a, cfg, buttons(t));
      stepArena(c, cfg, buttons(t));
    }
    expect(hashArena(c)).toBe(hashArena(a));
  });

  it('plays whole rounds with computer fighters on every level', () => {
    for (const level of LEVELS) {
      const cfg: ArenaConfig = { players: 4, bots: [2, 2, 2, 2], levels: [level], seed: 9, target: 99, scoreEvery: 99 };
      const s = createArena(cfg);
      let rounds = 0;
      for (let t = 0; t < 60 * 60 * 4 && rounds < 4; t++) {
        const before = s.phase;
        stepArena(s, cfg, []);
        if (before === 'fight' && s.phase === 'end') rounds++;
      }
      expect(rounds, level.name).toBe(4);
    }
  });

  it('runs a match to the stand and starts a new one', () => {
    const cfg: ArenaConfig = { players: 3, bots: [3, 3, 3], levels: LEVELS, seed: 5, target: 3, scoreEvery: 2 };
    const s = createArena(cfg);
    const phases = new Set<string>();
    let t = 0;
    while (s.phase !== 'match' && t < 60 * 60 * 20) {
      stepArena(s, cfg, []);
      phases.add(s.phase);
      t++;
    }
    expect(s.phase).toBe('match');
    expect(phases.has('scores')).toBe(true);
    expect(phases.has('wipe')).toBe(true);
    expect(s.fighters[s.winner].score).toBe(3);
    // With no person playing, a new match starts by itself.
    for (let i = 0; i < 800; i++) stepArena(s, cfg, []);
    expect(s.fighters.every((f) => f.score <= 1)).toBe(true);
    expect(s.matches).toBe(1);
  });

  it('takes a fighter out with one nail', () => {
    const { s, cfg, left, right } = duel([
      [18, 6, 'n'],
      [18, 29, 'n'],
    ]);
    run(s, cfg, 5, () => only(left, 0));
    run(s, cfg, 1, () => only(left, ABtn.Grab));
    expect(heldItem(s, s.fighters[left])?.kind).toBe('n');
    run(s, cfg, 2, () => only(left, ABtn.Right));
    const events: ArenaEvent[] = [];
    run(s, cfg, 1, () => only(left, ABtn.Use), events);
    run(s, cfg, 60, () => only(left, 0), events);
    expect(s.fighters[right].alive).toBe(false);
    expect(s.fighters[left].kills).toBe(1);
    expect(events.find((e) => e.type === 'down')?.kind).toBe('n');
  });

  it('lets a bucket stop one nail at the head', () => {
    const { s, cfg, left, right } = duel([[18, 6, 'n'], [18, 29, 'h'], [18, 31, 'h']]);
    run(s, cfg, 5, () => [0, 0]);
    run(s, cfg, 1, () => [ABtn.Grab, ABtn.Grab]);
    expect(s.fighters[right].helmet).toBe(true);
    run(s, cfg, 2, () => only(left, ABtn.Right));
    run(s, cfg, 1, () => only(left, ABtn.Use));
    run(s, cfg, 60, () => [0, 0]);
    expect(s.fighters[right].alive).toBe(true);
    expect(s.fighters[right].helmet).toBe(false);
    run(s, cfg, 1, () => only(left, ABtn.Use));
    run(s, cfg, 60, () => [0, 0]);
    expect(s.fighters[right].alive).toBe(false);
  });

  it('lets nails fly over a fighter who falls over on purpose', () => {
    const { s, cfg, left, right } = duel([[18, 6, 'n'], [18, 29, 'n']]);
    run(s, cfg, 5, () => [0, 0]);
    run(s, cfg, 1, () => only(left, ABtn.Grab));
    run(s, cfg, 2, () => only(left, ABtn.Right));
    run(s, cfg, 1, () => only(right, ABtn.Rag));
    expect(s.fighters[right].ragdoll).toBeGreaterThan(0);
    run(s, cfg, 1, () => only(left, ABtn.Use));
    run(s, cfg, 14, () => [0, 0]);
    expect(s.fighters[right].alive).toBe(true);
  });

  it('blows up a pipe bomb in the hands after its fuse', () => {
    const { s, cfg, left } = duel([[18, 6, 'b'], [18, 29, 'b']]);
    run(s, cfg, 5, () => [0, 0]);
    run(s, cfg, 1, () => only(left, ABtn.Grab));
    run(s, cfg, 1, () => only(left, ABtn.Use));
    run(s, cfg, 140, () => [0, 0]);
    expect(s.fighters[left].alive).toBe(true);
    const events: ArenaEvent[] = [];
    run(s, cfg, 12, () => [0, 0], events);
    expect(events.some((e) => e.type === 'boom')).toBe(true);
    expect(s.fighters[left].alive).toBe(false);
  });

  it('takes out a fighter who falls into a pit', () => {
    const level = buildLevel('PIT', 'junkyard', [
      [19, 0, fill('#', 16)],
      [19, 24, fill('#', 16)],
      [18, 5, 'S'],
      [18, 30, 'S'],
      [18, 2, 'n'],
    ]);
    const cfg: ArenaConfig = { players: 2, bots: [0, 0], levels: [level], seed: 1 };
    const s = createArena(cfg);
    const left = s.fighters[0].x < s.fighters[1].x ? 0 : 1;
    run(s, cfg, 120, () => only(left, ABtn.Right));
    expect(s.fighters[left].alive).toBe(false);
    expect(s.fighters[left].falls).toBe(1);
  });

  it('breaks glass with a shot', () => {
    const { s, cfg, left } = duel([[18, 6, 'n'], [18, 29, 'n'], [17, 15, 'G'], [18, 15, 'G']]);
    const glassBefore = s.tiles.filter((t) => t === 2).length;
    run(s, cfg, 5, () => [0, 0]);
    run(s, cfg, 1, () => only(left, ABtn.Grab));
    run(s, cfg, 2, () => only(left, ABtn.Right));
    run(s, cfg, 1, () => only(left, ABtn.Use));
    run(s, cfg, 30, () => [0, 0]);
    expect(s.tiles.filter((t) => t === 2).length).toBeLessThan(glassBefore);
  });

  it('sends a turret nail back with the rebar', () => {
    const level = buildLevel('TURRET', 'junkyard', [...floor, [18, 19, 'S'], [18, 21, 'r'], [18, 1, 'x']]);
    const cfg: ArenaConfig = { players: 1, bots: [0], levels: [level], seed: 1, challenge: { goal: 'turrets', limit: 6000 } };
    const s = createArena(cfg);
    run(s, cfg, 3, () => [0]);
    // Walk to the rebar and take it.
    run(s, cfg, 14, () => [ABtn.Right]);
    run(s, cfg, 1, () => [ABtn.Grab]);
    expect(heldItem(s, s.fighters[0])?.kind).toBe('r');
    // Face the turret, and swing when its nail is close.
    run(s, cfg, 1, () => [ABtn.Left]);
    const events: ArenaEvent[] = [];
    for (let t = 0; t < 600 && s.challenge!.count === 0; t++) {
      const me = s.fighters[0];
      const near = s.shots.some((b) => b.owner < 0 && me.x - b.x < 60 * 256 && me.x - b.x > 0);
      stepArena(s, cfg, [near && me.swing === 0 ? ABtn.Use : 0], events);
      if (!me.alive) break;
    }
    expect(events.some((e) => e.type === 'ting')).toBe(true);
    expect(s.challenge!.count).toBe(1);
    expect(s.challenge!.done).toBe(true);
  });

  it('lets a crouching fighter crawl under a low roof', () => {
    const def = CHALLENGES.find((c) => c.id === 'slide')!;
    const cfg: ArenaConfig = { players: 1, bots: [0], levels: [def.level], seed: 1, challenge: def.rules! };
    const s = createArena(cfg);
    // The first low roof covers columns 9 to 12.
    run(s, cfg, 200, () => [ABtn.Right | ABtn.Down]);
    expect(s.fighters[0].x / 256).toBeGreaterThan(13 * 16 + 8);
    expect(s.fighters[0].alive).toBe(true);
  });

  it('gives the blast jump more height than a jump', () => {
    const level = buildLevel('HIGH', 'towers', [...floor, [18, 10, 'S'], [18, 11, 's']]);
    const cfg: ArenaConfig = { players: 1, bots: [0], levels: [level], seed: 1 };
    const top = (fire: boolean) => {
      const s = createArena(cfg);
      run(s, cfg, 3, () => [0]);
      if (fire) run(s, cfg, 1, () => [ABtn.Grab]);
      run(s, cfg, 2, () => [ABtn.Left]);
      let best = s.fighters[0].y;
      let fired = 0;
      for (let t = 0; t < 120; t++) {
        const f = s.fighters[0];
        const shoot = fire && t > 10 && f.vy > -256 && fired < 2 && f.fireCd === 0 && t % 2 === 0;
        if (shoot) fired++;
        stepArena(s, cfg, [(t < 40 ? ABtn.Up : 0) | (shoot ? ABtn.Use : 0)]);
        best = Math.min(best, s.fighters[0].y);
      }
      return (s.fighters[0].y - best) / 256;
    };
    const plain = top(false);
    const blast = top(true);
    expect(plain).toBeLessThan(80);
    // The first blast challenge ledge is five tiles (80 pixels) up.
    expect(blast).toBeGreaterThan(84);
  });

  it('lets a player finish the blast jump challenge in gold time', () => {
    const def = CHALLENGES.find((c) => c.id === 'blast')!;
    const cfg: ArenaConfig = { players: 1, bots: [0], levels: [def.level], seed: 1, challenge: def.rules! };
    const s = createArena(cfg);
    const me = s.fighters[0];
    const step = (b: number) => stepArena(s, cfg, [b]);
    const goTo = (x: number) => {
      for (let t = 0; t < 300 && Math.abs(me.x / 256 - x) > 3; t++) step(me.x / 256 < x ? ABtn.Right : ABtn.Left);
      for (let t = 0; t < 20; t++) step(0);
    };
    // Stand with the back to the wall, jump, and fire twice in the air.
    const climb = (wall: number) => {
      goTo(wall - 22);
      step(ABtn.Left);
      for (let t = 0; t < 10; t++) step(0);
      let fired = 0;
      for (let t = 0; t < 120; t++) {
        const fire = t > 14 && me.vy > -300 && fired < 2 && me.fireCd === 0 && !me.grounded;
        if (fire) fired++;
        step((t < 60 ? ABtn.Up : 0) | (fire ? ABtn.Use : 0));
      }
    };
    goTo(12 * 16 + 8);
    step(ABtn.Grab);
    climb(22 * 16);
    goTo(25 * 16 + 8);
    step(ABtn.Grab);
    step(0);
    if (!heldItem(s, me)) step(ABtn.Grab);
    climb(30 * 16);
    goTo(36 * 16 + 8);
    expect(s.challenge!.done).toBe(true);
    expect(s.challenge!.time / 60).toBeLessThan(def.gold);
  });

  it('ends a challenge with done or failed', () => {
    const def = CHALLENGES.find((c) => c.id === 'cans')!;
    const cfg: ArenaConfig = { players: 1, bots: [0], levels: [def.level], seed: 1, challenge: { goal: 'targets', limit: 120 } };
    const s = createArena(cfg);
    expect(s.challenge!.total).toBe(10);
    run(s, cfg, 300, () => [0]);
    expect(s.challenge!.failed).toBe(true);
    expect(s.phase).toBe('over');
    expect(medalFor(def, false, 0)).toBe(0);
    expect(medalFor(def, true, 40)).toBe(1);
    expect(medalFor(def, true, 25)).toBe(2);
    expect(medalFor(def, true, 10)).toBe(3);
  });
});
