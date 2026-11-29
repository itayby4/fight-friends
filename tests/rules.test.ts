// The rules added in version 3: extra attacks, attack chains, presses kept
// through a freeze, the super meter and ledges.

import { describe, expect, it } from 'vitest';
import templateJson from '../characters/template.json';
import { scrapper, zippy } from '../src/game/roster';
import { junkyard } from '../src/game/stages/junkyard';
import { CharacterError, loadCharacter, toRaw, type CharacterDef } from '../src/sim/character';
import { fromPx } from '../src/sim/fixed';
import { Btn } from '../src/sim/input';
import {
  createState,
  LEDGE_HANG_MAX,
  ledgesOf,
  METER_MAX,
  step,
  SUPER_FREEZE,
  type MatchConfig,
} from '../src/sim/sim';
import { Action, MoveSlot, type SimState } from '../src/sim/types';

/** A fighter with only the four main attacks, so the extra ones are borrowed. */
const plain = loadCharacter(templateJson);
const cfg: MatchConfig = { stage: junkyard, chars: [scrapper, zippy] };
const plainCfg: MatchConfig = { stage: junkyard, chars: [plain, zippy] };

function run(s: SimState, ticks: number, inputs: readonly number[] = [0, 0], c = cfg): void {
  for (let i = 0; i < ticks; i++) step(s, inputs, c);
}

/** A fight with the two fighters close together, player 1 facing player 2. */
function close(c = cfg): SimState {
  const s = createState(c);
  const [a, v] = s.fighters;
  v.x = a.x + fromPx(24);
  return s;
}

/**
 * Hold no buttons until player 1's attack has hit and its chain is about to
 * open: the next tick is the first one where a cancel works.
 */
function toChainPoint(s: SimState, c = cfg): void {
  const a = s.fighters[0];
  for (let t = 0; t < 60; t++) {
    const m = c.chars[0].moves.neutral;
    if (a.connected && s.hitstop === 0 && s.superFreeze === 0 && a.moveFrame >= m.startup + m.active - 1) return;
    step(s, [0, 0], c);
  }
  throw new Error('the chain never opened');
}

/** Hold no buttons until the attacker is free, counting the ticks. */
function untilFree(s: SimState, c = cfg): number {
  let t = 0;
  while (s.fighters[0].action !== Action.Free && t < 200) {
    step(s, [0, 0], c);
    t++;
  }
  return t;
}

describe('extra attacks', () => {
  it('a character without them borrows the main attacks', () => {
    expect(plain.moves.down).toBe(plain.moves.neutral);
    expect(plain.moves.dash).toBe(plain.moves.side);
    expect(plain.moves.airUp).toBe(plain.moves.up);
    expect(plain.moves.airDown).toBe(plain.moves.air);
    expect(plain.rootSlot[MoveSlot.Down]).toBe(MoveSlot.Neutral);
    expect(plain.rootSlot[MoveSlot.Dash]).toBe(MoveSlot.Side);
    expect(scrapper.moves.down).not.toBe(scrapper.moves.neutral);
  });

  it('extra attacks need format 2, and are kept when saving', () => {
    const raw = structuredClone(templateJson) as Record<string, unknown> & { moves: Record<string, unknown> };
    raw.moves.down = { ...raw.moves.neutral as object, damage: 3 };
    expect(() => loadCharacter(raw)).toThrow(CharacterError);
    raw.format = 2;
    const c = loadCharacter(raw);
    expect(c.moves.down).not.toBe(c.moves.neutral);
    expect(c.rootSlot[MoveSlot.Down]).toBe(MoveSlot.Down);
    const again = toRaw(c);
    expect(again.format).toBe(2);
    expect(loadCharacter(again).moves.down.damage).toBe(30);
    // A character with nothing new is still saved as format 1.
    expect(toRaw(plain).format).toBe(1);
  });

  it('down + attack, and attack while running, pick the new slots', () => {
    const s = createState(cfg);
    run(s, 1, [Btn.Down | Btn.Attack, 0]);
    expect(s.fighters[0].move).toBe(MoveSlot.Down);
    untilFree(s);
    run(s, 12, [Btn.Right, 0]);
    run(s, 1, [Btn.Right | Btn.Attack, 0]);
    expect(s.fighters[0].move).toBe(MoveSlot.Dash);
  });

  it('up or down + attack in the air pick the air slots', () => {
    const s = createState(cfg);
    run(s, 4, [Btn.Jump, 0]);
    run(s, 1, [Btn.Up | Btn.Attack, 0]);
    expect(s.fighters[0].move).toBe(MoveSlot.AirUp);
  });
});

describe('attack chains', () => {
  it('a hit can be cancelled into a different attack', () => {
    const s = close();
    const a = s.fighters[0];
    run(s, 1, [Btn.Attack, 0]);
    toChainPoint(s);
    // Still in the neutral attack: now cancel it into the side attack.
    expect(a.action).toBe(Action.Attack);
    expect(a.move).toBe(MoveSlot.Neutral);
    run(s, 1, [Btn.Right | Btn.Attack, 0]);
    expect(a.move).toBe(MoveSlot.Side);
    expect(a.moveFrame).toBe(0);
  });

  it('the same move cannot be used twice, not even under a borrowed name', () => {
    const s = close(plainCfg);
    const a = s.fighters[0];
    run(s, 1, [Btn.Attack, 0], plainCfg);
    toChainPoint(s, plainCfg);
    run(s, 1, [Btn.Attack, 0], plainCfg);
    expect(a.move).toBe(MoveSlot.Neutral);
    expect(a.moveFrame).not.toBe(0);
    run(s, 1, [0, 0], plainCfg);
    run(s, 1, [Btn.Down | Btn.Attack, 0], plainCfg);
    expect(a.move).toBe(MoveSlot.Neutral);
    expect(a.moveFrame).not.toBe(0);
  });

  it('a miss cannot be cancelled', () => {
    const s = createState(cfg);
    const a = s.fighters[0];
    run(s, 1, [Btn.Attack, 0]);
    run(s, scrapper.moves.neutral.startup + scrapper.moves.neutral.active + 1);
    run(s, 1, [Btn.Right | Btn.Attack, 0]);
    expect(a.move).toBe(MoveSlot.Neutral);
  });

  it('a blocked hit cannot be cancelled', () => {
    const s = close();
    const a = s.fighters[0];
    run(s, 4, [0, Btn.Shield]);
    run(s, 1, [Btn.Attack, Btn.Shield]);
    run(s, 16, [0, Btn.Shield]);
    expect(a.connected).toBe(false);
    run(s, 1, [Btn.Right | Btn.Attack, Btn.Shield]);
    expect(a.move).not.toBe(MoveSlot.Side);
  });

  it('a press during the freeze after a hit is kept for the chain', () => {
    const s = close();
    const a = s.fighters[0];
    run(s, 1, [Btn.Attack, 0]);
    let t = 0;
    while (s.hitstop === 0 && t++ < 30) run(s, 1);
    expect(s.hitstop).toBeGreaterThan(0);
    // Tap attack during the freeze and let go of it before the freeze
    // ends, still holding toward the other fighter.
    run(s, 1, [Btn.Right | Btn.Attack, 0]);
    run(s, 30, [Btn.Right, 0]);
    expect(a.chainUsed & (1 << MoveSlot.Side)).not.toBe(0);
  });

  it('a chain has at most three attacks', () => {
    const s = close();
    const [a, v] = s.fighters;
    v.damage = 0;
    const links = [Btn.Attack, Btn.Right | Btn.Attack, Btn.Up | Btn.Attack, Btn.Down | Btn.Attack];
    let used = 0;
    for (const buttons of links) {
      let t = 0;
      while (t++ < 60) {
        step(s, [buttons, 0], cfg);
        step(s, [0, 0], cfg);
        used = Math.max(used, popcount(a.chainUsed));
        if (a.action === Action.Free) break;
      }
    }
    expect(used).toBeLessThanOrEqual(3);
  });
});

describe('the super', () => {
  it('fills from damage dealt and taken, and half is lost on a knock-out', () => {
    const s = close();
    const [a, v] = s.fighters;
    run(s, 1, [Btn.Attack, 0]);
    run(s, 12);
    expect(a.meter).toBe(v.damage);
    expect(v.meter).toBe(Math.floor(v.damage / 2));
    a.meter = 800;
    a.y = junkyard.blast.bottom + fromPx(10);
    run(s, 1);
    expect(a.meter).toBe(400);
  });

  it('attack + special with a full meter starts the super and freezes the fight', () => {
    const s = close();
    const a = s.fighters[0];
    a.meter = METER_MAX;
    run(s, 1, [Btn.Attack | Btn.Special, 0]);
    expect(a.move).toBe(MoveSlot.Super);
    expect(a.meter).toBe(0);
    expect(s.superFreeze).toBe(SUPER_FREEZE);
    const frame = a.moveFrame;
    run(s, SUPER_FREEZE - 1);
    expect(a.moveFrame).toBe(frame);
  });

  it('the second button a moment later still counts', () => {
    const s = close();
    const a = s.fighters[0];
    a.meter = METER_MAX;
    run(s, 1, [Btn.Attack, 0]);
    expect(a.move).toBe(MoveSlot.Neutral);
    run(s, 1, [Btn.Attack | Btn.Special, 0]);
    expect(a.move).toBe(MoveSlot.Super);
  });

  it('without a full meter, the buttons make a normal attack', () => {
    const s = close();
    const a = s.fighters[0];
    a.meter = METER_MAX - 1;
    run(s, 1, [Btn.Attack | Btn.Special, 0]);
    expect(a.move).toBe(MoveSlot.Special);
  });

  it('hits every fighter the same, whatever they weigh or the attacker\'s power', () => {
    const launch = (victim: CharacterDef) => {
      const c: MatchConfig = { stage: junkyard, chars: [zippy, victim] };
      const s = close(c);
      s.fighters[0].meter = METER_MAX;
      let speed = 0;
      run(s, 1, [Btn.Attack | Btn.Special, 0], c);
      for (let t = 0; t < 200 && speed === 0; t++) {
        step(s, [0, 0], c);
        if (s.fighters[1].action === Action.Hitstun) speed = Math.abs(s.fighters[1].vx) + Math.abs(s.fighters[1].vy);
      }
      return speed;
    };
    const onLight = launch(zippy);
    expect(onLight).toBeGreaterThan(0);
    expect(launch(scrapper)).toBe(onLight);
  });
});

describe('ledges', () => {
  /** A fighter falling just outside the left edge of the junkyard floor. */
  function falling(): SimState {
    const s = createState(cfg);
    const f = s.fighters[0];
    const edge = ledgesOf(junkyard)[0];
    f.grounded = false;
    f.x = edge.x - fromPx(10);
    // The hands (three quarters of the way up the body) just above the edge.
    f.y = edge.y + Math.floor((scrapper.bodyH * 3) / 4) - fromPx(4);
    f.vy = 200;
    return s;
  }

  it('a falling fighter catches the ledge, and is safe for a moment', () => {
    const s = falling();
    const f = s.fighters[0];
    run(s, 4);
    expect(f.action).toBe(Action.Ledge);
    expect(f.invuln).toBeGreaterThan(0);
  });

  it('holding down lets the fighter fall past', () => {
    const s = falling();
    run(s, 4, [Btn.Down, 0]);
    expect(s.fighters[0].action).not.toBe(Action.Ledge);
  });

  it('up climbs onto the stage after a short moment', () => {
    const s = falling();
    const f = s.fighters[0];
    run(s, 4);
    run(s, 1, [Btn.Up, 0]);
    expect(f.action).toBe(Action.Ledge);
    run(s, 8);
    run(s, 1, [Btn.Up, 0]);
    expect(f.grounded).toBe(true);
    expect(f.y).toBe(junkyard.solids[0].top);
    expect(f.x).toBeGreaterThan(junkyard.solids[0].left);
  });

  it('no second catch before landing, and nobody hangs forever', () => {
    const s = falling();
    const f = s.fighters[0];
    run(s, 4);
    run(s, LEDGE_HANG_MAX + 2);
    expect(f.action).toBe(Action.Free);
    run(s, 10);
    expect(f.action).not.toBe(Action.Ledge);
  });

  it('a newcomer knocks the holder off', () => {
    const s = falling();
    const [a, b] = s.fighters;
    run(s, 4);
    expect(a.action).toBe(Action.Ledge);
    const edge = ledgesOf(junkyard)[0];
    b.grounded = false;
    b.action = Action.Free;
    b.x = edge.x - fromPx(8);
    b.y = edge.y + Math.floor((zippy.bodyH * 3) / 4) - fromPx(4);
    b.vy = 200;
    run(s, 4);
    expect(b.action).toBe(Action.Ledge);
    expect(a.action).not.toBe(Action.Ledge);
  });
});

function popcount(n: number): number {
  let c = 0;
  for (let v = n; v; v &= v - 1) c++;
  return c;
}
