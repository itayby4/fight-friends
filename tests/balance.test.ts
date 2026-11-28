import { describe, expect, it } from 'vitest';
import scrapperJson from '../characters/builtin/scrapper/character.json';
import zippyJson from '../characters/builtin/zippy/character.json';
import { MOVE_BUDGET, MOVE_CAP, moveCost, specialCost } from '../src/balance/cost';
import { formatReport, requireFairCharacter, validateCharacter } from '../src/balance/validate';
import { CharacterError, type MoveSpec, type SpecialSpec } from '../src/sim/character';

const baseMove: MoveSpec = {
  damage: 8,
  knockback: 25,
  growth: 40,
  angle: [80, 50],
  hitbox: { x: 20, y: 22, w: 24, h: 18 },
  startup: 8,
  active: 3,
  recovery: 14,
};

describe('move cost', () => {
  it('more damage costs more', () => {
    expect(moveCost({ ...baseMove, damage: 12 })).toBeGreaterThan(moveCost(baseMove));
  });

  it('more knockback costs more', () => {
    expect(moveCost({ ...baseMove, knockback: 40 })).toBeGreaterThan(moveCost(baseMove));
    expect(moveCost({ ...baseMove, growth: 70 })).toBeGreaterThan(moveCost(baseMove));
  });

  it('a bigger or longer-reaching hitbox costs more', () => {
    const bigger = { ...baseMove, hitbox: { ...baseMove.hitbox, w: 40, h: 30 } };
    const further = { ...baseMove, hitbox: { ...baseMove.hitbox, x: 40 } };
    expect(moveCost(bigger)).toBeGreaterThan(moveCost(baseMove));
    expect(moveCost(further)).toBeGreaterThan(moveCost(baseMove));
  });

  it('a faster move costs more', () => {
    expect(moveCost({ ...baseMove, startup: 3 })).toBeGreaterThan(moveCost(baseMove));
    expect(moveCost({ ...baseMove, recovery: 6 })).toBeGreaterThan(moveCost(baseMove));
  });

  it('staying active longer costs more', () => {
    expect(moveCost({ ...baseMove, active: 8 })).toBeGreaterThan(moveCost(baseMove));
  });

  it('a fast start costs more than an equally fast finish', () => {
    const fastStart = moveCost({ ...baseMove, startup: baseMove.startup - 4 });
    const fastFinish = moveCost({ ...baseMove, recovery: baseMove.recovery - 4 });
    expect(fastStart).toBeGreaterThan(fastFinish);
  });

  it('a dash costs more the further it travels', () => {
    const dash: SpecialSpec = { ...baseMove, active: 10, template: 'dash', speed: 40 };
    expect(specialCost(dash)).toBeGreaterThan(moveCost(dash));
    expect(specialCost({ ...dash, speed: 80 })).toBeGreaterThan(specialCost(dash));
  });

  it('a projectile costs more when it is faster, bigger or lasts longer', () => {
    const shot: SpecialSpec = {
      ...baseMove,
      hitbox: { x: 0, y: 0, w: 0, h: 0 },
      active: 1,
      template: 'projectile',
      speed: 40,
      size: 8,
      life: 60,
    };
    const base = specialCost(shot);
    expect(specialCost({ ...shot, speed: 80 })).toBeGreaterThan(base);
    expect(specialCost({ ...shot, size: 20 })).toBeGreaterThan(base);
    expect(specialCost({ ...shot, life: 110 })).toBeGreaterThan(base);
  });

  it('costs are whole numbers', () => {
    expect(Number.isInteger(moveCost(baseMove))).toBe(true);
  });
});

describe('validator', () => {
  it('accepts both built-in characters', () => {
    for (const json of [scrapperJson, zippyJson]) {
      const report = validateCharacter(json);
      expect(report.errors).toEqual([]);
      expect(report.ok).toBe(true);
      expect(report.moveTotal).toBeLessThanOrEqual(MOVE_BUDGET);
      for (const line of report.moveCosts) expect(line.cost).toBeLessThanOrEqual(MOVE_CAP);
    }
  });

  it('rejects one move that is strong and fast at once', () => {
    const cheat = structuredClone(zippyJson);
    cheat.moves.neutral = {
      ...cheat.moves.neutral,
      damage: 25,
      knockback: 60,
      growth: 120,
      startup: 2,
      recovery: 4,
    };
    const report = validateCharacter(cheat);
    expect(report.ok).toBe(false);
    expect(report.errors.join('\n')).toMatch(/the neutral move costs/);
  });

  it('rejects many good moves that are too much together', () => {
    const cheat = structuredClone(zippyJson);
    // Each move stays under the single-move cap, but the set is too strong.
    const strong = {
      damage: 12, knockback: 34, growth: 62, angle: [85, 50],
      hitbox: { x: 26, y: 24, w: 30, h: 20 },
      startup: 5, active: 4, recovery: 9,
    };
    cheat.moves.neutral = strong;
    cheat.moves.side = strong;
    cheat.moves.up = strong;
    cheat.moves.air = strong;
    const report = validateCharacter(cheat);
    for (const line of report.moveCosts) expect(line.cost).toBeLessThanOrEqual(MOVE_CAP);
    expect(report.ok).toBe(false);
    expect(report.errors.join('\n')).toMatch(/move budget is 75\.0/);
  });

  it('rejects too many stat points and says why', () => {
    const cheat = structuredClone(scrapperJson);
    cheat.stats.speed = 40;
    const report = validateCharacter(cheat);
    expect(report.ok).toBe(false);
    expect(report.errors[0]).toMatch(/budget is 100/);
  });

  it('rejects a body too small to hit', () => {
    const tiny = structuredClone(zippyJson);
    tiny.stats.size = 30;
    tiny.stats.speed = 14;
    const report = validateCharacter(tiny);
    expect(report.ok).toBe(false);
    expect(report.errors[0]).toMatch(/stats\.size must be a whole number from 0 to 24/);
  });

  it('finds a move that can be repeated forever', () => {
    const looper = structuredClone(zippyJson);
    // An instant jab with a huge hitbox: it comes out again before the
    // victim can move, and the victim never gets out of its reach.
    looper.moves.neutral = {
      damage: 2, knockback: 40, growth: 0, angle: [100, 0],
      hitbox: { x: 20, y: 20, w: 80, h: 80 },
      startup: 1, active: 2, recovery: 1,
    };
    const report = validateCharacter(looper);
    expect(report.ok).toBe(false);
    expect(report.errors.join('\n')).toMatch(/may never end/);
  });

  it('ordinary quick jabs cannot loop, because hitstun shrinks in a combo', () => {
    const jabber = structuredClone(zippyJson);
    jabber.moves.neutral = {
      damage: 2, knockback: 10, growth: 0, angle: [100, 0],
      hitbox: { x: 16, y: 20, w: 18, h: 14 },
      startup: 1, active: 2, recovery: 1,
    };
    const report = validateCharacter(jabber);
    expect(report.errors.join('\n')).not.toMatch(/may never end/);
  });

  it('reports the combos it found for a fair character', () => {
    const report = validateCharacter(scrapperJson);
    expect(report.combos?.strongest.hits).toBeGreaterThan(0);
    expect(report.combos?.errors).toEqual([]);
    expect(formatReport(report)).toMatch(/Combos: strongest found does/);
  });

  it('rejects a look part that does not exist', () => {
    const odd = structuredClone(zippyJson);
    odd.look.hair = 'dragon';
    const report = validateCharacter(odd);
    expect(report.ok).toBe(false);
    expect(report.errors[0]).toMatch(/look\.hair must be one of: none, short, afro/);
  });

  it('fills in look parts that are left out, and ignores unknown ones', () => {
    const partial: Record<string, unknown> = structuredClone(zippyJson);
    partial.look = { hair: 'afro', head: 'box' };
    const report = validateCharacter(partial);
    expect(report.ok).toBe(true);
    expect(report.character?.look.hair).toBe('afro');
    expect(report.character?.look.outfit).toBeTypeOf('string');
    expect(report.character?.look).not.toHaveProperty('head');
  });

  it('gives a character without a look the same parts every time', () => {
    const plain: Record<string, unknown> = structuredClone(zippyJson);
    delete plain.look;
    const first = validateCharacter(plain).character;
    const second = validateCharacter(plain).character;
    expect(first?.look).toEqual(second?.look);
    expect(first?.look.hair).toBeTypeOf('string');
  });

  it('reports instead of crashing on a broken file', () => {
    for (const bad of [null, 42, 'hello', [], {}, { format: 1 }]) {
      const report = validateCharacter(bad);
      expect(report.ok).toBe(false);
      expect(report.errors.length).toBeGreaterThan(0);
    }
  });

  it('ignores extra fields, so a file cannot smuggle anything in', () => {
    const sneaky = { ...structuredClone(scrapperJson), script: 'alert(1)', powerMult: 999 };
    const report = validateCharacter(sneaky);
    expect(report.ok).toBe(true);
    expect(report.character?.powerMult).toBe(validateCharacter(scrapperJson).character?.powerMult);
    expect(report.character).not.toHaveProperty('script');
  });

  it('notes unspent points without rejecting', () => {
    const modest = structuredClone(scrapperJson);
    modest.stats.power = 20;
    const report = validateCharacter(modest);
    expect(report.ok).toBe(true);
    expect(report.warnings.join('\n')).toMatch(/8 stat points are not spent/);
  });

  it('requireFairCharacter throws for an unfair character', () => {
    const cheat = structuredClone(scrapperJson);
    cheat.special.speed = 90;
    cheat.special.active = 20;
    expect(() => requireFairCharacter(cheat)).toThrow(CharacterError);
    expect(requireFairCharacter(scrapperJson).name).toBe('Scrapper');
  });

  it('writes a report people can read', () => {
    const text = formatReport(validateCharacter(scrapperJson));
    expect(text).toMatch(/Scrapper by Fight Friends/);
    expect(text).toMatch(/Stats: 100 of 100 points/);
    expect(text).toMatch(/Result: FAIR/);
    expect(formatReport(validateCharacter({}))).toMatch(/Result: NOT ALLOWED/);
  });
});
