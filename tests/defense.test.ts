import { describe, expect, it } from 'vitest';
import scrapperJson from '../characters/builtin/scrapper/character.json';
import { specialCost } from '../src/balance/cost';
import { requireFairCharacter } from '../src/balance/validate';
import type { SpecialSpec } from '../src/sim/character';
import { junkyard } from '../src/game/stages/junkyard';
import { scrapper, zippy } from '../src/game/roster';
import { fromPx } from '../src/sim/fixed';
import { Btn } from '../src/sim/input';
import {
  createState,
  DODGE_TICKS,
  GRAB_MISS_RECOVERY,
  GRAB_STARTUP,
  isDodgeSafe,
  isShielding,
  SHIELD_BREAK_STUN,
  SHIELD_MAX,
  step,
  type MatchConfig,
} from '../src/sim/sim';
import { Action, type SimEvent, type SimState } from '../src/sim/types';

const cfg: MatchConfig = { stage: junkyard, chars: [scrapper, zippy] };

function run(s: SimState, ticks: number, inputs: readonly number[], events?: SimEvent[]): void {
  for (let i = 0; i < ticks; i++) step(s, inputs, cfg, events);
}

/** Two fighters standing close enough for Scrapper's jab to reach. */
function closeUp(): SimState {
  const s = createState(cfg);
  s.fighters[1].x = s.fighters[0].x + fromPx(24);
  return s;
}

describe('shield', () => {
  it('blocks an attack: no damage and no hitstun', () => {
    const s = closeUp();
    const events: SimEvent[] = [];
    run(s, 3, [0, Btn.Shield], events);
    run(s, 1, [Btn.Attack, Btn.Shield], events);
    run(s, 12, [0, Btn.Shield], events);
    const v = s.fighters[1];
    expect(v.damage).toBe(0);
    expect(v.action).toBe(Action.Shield);
    expect(v.shield).toBeLessThan(SHIELD_MAX);
    expect(events.some((e) => e.type === 'block')).toBe(true);
    expect(events.some((e) => e.type === 'hit')).toBe(false);
  });

  it('does not block on the very first ticks', () => {
    const s = createState(cfg);
    run(s, 1, [0, Btn.Shield]);
    expect(s.fighters[1].action).toBe(Action.Shield);
    expect(isShielding(s.fighters[1])).toBe(false);
    run(s, 2, [0, Btn.Shield]);
    expect(isShielding(s.fighters[1])).toBe(true);
  });

  it('wears down while held, breaks, and leaves the fighter stunned', () => {
    const s = createState(cfg);
    const v = s.fighters[1];
    const events: SimEvent[] = [];
    run(s, SHIELD_MAX / 2 + 2, [0, Btn.Shield], events);
    expect(v.action).toBe(Action.Hitstun);
    expect(v.timer).toBeGreaterThan(SHIELD_BREAK_STUN - 5);
    expect(events.some((e) => e.type === 'shieldbreak')).toBe(true);
  });

  it('recharges when it is down', () => {
    const s = createState(cfg);
    const v = s.fighters[1];
    run(s, 60, [0, Btn.Shield]);
    const low = v.shield;
    run(s, 60, [0, 0]);
    expect(v.shield).toBeGreaterThan(low);
    run(s, 600, [0, 0]);
    expect(v.shield).toBe(SHIELD_MAX);
  });

  it('cannot be raised in the air', () => {
    const s = createState(cfg);
    run(s, 1, [0, Btn.Jump]);
    run(s, 5, [0, Btn.Shield]);
    expect(s.fighters[1].action).toBe(Action.Free);
  });
});

describe('grab', () => {
  it('goes through a shield and throws the fighter', () => {
    const s = closeUp();
    const v = s.fighters[1];
    const events: SimEvent[] = [];
    run(s, 4, [0, Btn.Shield], events);
    run(s, 1, [Btn.Shield | Btn.Attack, Btn.Shield], events);
    expect(s.fighters[0].action).toBe(Action.Grab);
    run(s, GRAB_STARTUP + 2, [0, Btn.Shield], events);
    expect(v.damage).toBeGreaterThan(0);
    expect(v.action).toBe(Action.Hitstun);
    expect(events.some((e) => e.type === 'block')).toBe(false);
  });

  it('leaves the fighter open when it misses', () => {
    const s = createState(cfg);
    const a = s.fighters[0];
    run(s, 1, [Btn.Shield | Btn.Attack, 0]);
    run(s, GRAB_STARTUP + GRAB_MISS_RECOVERY - 2, [0, 0]);
    expect(a.action).toBe(Action.Grab);
    run(s, 8, [0, 0]);
    expect(a.action).toBe(Action.Free);
    expect(s.fighters[1].damage).toBe(0);
  });

  it('cannot catch a fighter who rolls away', () => {
    const s = closeUp();
    const v = s.fighters[1];
    run(s, 3, [0, Btn.Shield]);
    run(s, 1, [Btn.Shield | Btn.Attack, Btn.Shield | Btn.Right]);
    run(s, 30, [0, 0]);
    expect(v.damage).toBe(0);
  });
});

describe('dodge', () => {
  it('rolls sideways and cannot be hit in the middle', () => {
    const s = closeUp();
    const v = s.fighters[1];
    const startX = v.x;
    run(s, 3, [0, Btn.Shield]);
    // Scrapper starts a jab while Zippy rolls away to the right.
    run(s, 1, [Btn.Attack, Btn.Shield | Btn.Right]);
    expect(v.action).toBe(Action.Dodge);
    run(s, 4, [0, 0]);
    expect(isDodgeSafe(v)).toBe(true);
    run(s, DODGE_TICKS, [0, 0]);
    expect(v.damage).toBe(0);
    expect(v.x).toBeGreaterThan(startX + fromPx(20));
    expect(v.action).toBe(Action.Free);
  });
});

describe('leap special', () => {
  const leaperJson = structuredClone(scrapperJson) as Record<string, unknown>;
  leaperJson.special = {
    template: 'leap',
    damage: 7, knockback: 28, growth: 40, angle: [20, 100],
    hitbox: { x: 4, y: 36, w: 24, h: 26 },
    startup: 6, active: 10, recovery: 22,
    speed: 52,
  };
  const leaper = requireFairCharacter(leaperJson);
  const leapCfg: MatchConfig = { stage: junkyard, chars: [leaper, zippy] };

  it('carries the fighter upward', () => {
    const s = createState(leapCfg);
    const f = s.fighters[0];
    const floor = f.y;
    step(s, [Btn.Special, 0], leapCfg);
    let highest = floor;
    for (let i = 0; i < 40; i++) {
      step(s, [0, 0], leapCfg);
      highest = Math.min(highest, f.y);
    }
    expect(floor - highest).toBeGreaterThan(fromPx(60));
  });

  it('can be used only once until landing', () => {
    const s = createState(leapCfg);
    const f = s.fighters[0];
    step(s, [Btn.Special, 0], leapCfg);
    for (let i = 0; i < 20; i++) step(s, [0, 0], leapCfg);
    // In the air, with the special used up.
    expect(f.grounded).toBe(false);
    expect(f.specialUsed).toBe(true);
    for (let i = 0; i < 200; i++) step(s, [0, 0], leapCfg);
    // Back on the ground, it is ready again.
    expect(f.grounded).toBe(true);
    expect(f.specialUsed).toBe(false);
    step(s, [Btn.Special, 0], leapCfg);
    expect(f.action).toBe(Action.Attack);
  });

  it('costs more the higher it goes', () => {
    const base = leaperJson.special as SpecialSpec;
    expect(specialCost({ ...base, speed: 80 })).toBeGreaterThan(specialCost(base));
    expect(specialCost(base)).toBeGreaterThan(specialCost({ ...base, template: 'dash' }));
  });
});

describe('hit pause and events', () => {
  it('freezes the fight for a moment after a hit', () => {
    const s = closeUp();
    const events: SimEvent[] = [];
    run(s, 1, [Btn.Attack, 0], events);
    while (!events.some((e) => e.type === 'hit')) run(s, 1, [0, 0], events);
    expect(s.hitstop).toBeGreaterThan(0);
    const frozenX = s.fighters[1].x;
    run(s, 1, [0, 0], events);
    expect(s.fighters[1].x).toBe(frozenX);
    run(s, 20, [0, 0], events);
    expect(s.hitstop).toBe(0);
    expect(s.fighters[1].x).not.toBe(frozenX);
  });

  it('reports what happened, without changing the fight', () => {
    const play = (withEvents: boolean) => {
      const s = closeUp();
      const events: SimEvent[] = [];
      const sink = withEvents ? events : undefined;
      run(s, 1, [Btn.Attack | Btn.Jump, 0], sink);
      run(s, 60, [0, 0], sink);
      return { s, events };
    };
    const a = play(true);
    const b = play(false);
    expect(a.s).toEqual(b.s);
    expect(a.events.map((e) => e.type)).toContain('swing');
    expect(a.events.map((e) => e.type)).toContain('hit');
  });

  it('reports a knock-out and the end of the match', () => {
    const s = createState(cfg);
    const events: SimEvent[] = [];
    s.fighters[0].stocks = 1;
    s.fighters[0].x = junkyard.blast.left - 1;
    run(s, 1, [0, 0], events);
    expect(events.map((e) => e.type)).toEqual(['ko', 'end']);
  });
});
