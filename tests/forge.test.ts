// A model writes the draft of a fighter from a photo. Whatever it writes,
// the result must be a fair character.

import { describe, expect, it } from 'vitest';
import { validateCharacter } from '../src/balance/validate';
import { cleanShout, fitCharacter, fitStats } from '../src/forge/fit';
import { designInstructions, parseDesign, partsSheetPrompt, PhotoError } from '../src/forge/prompts';
import { roster } from '../src/game/roster';
import { BUDGET, STAT_MAX, STAT_NAMES, toRaw } from '../src/sim/character';

/** A small repeatable random number maker, so a failure can be found again. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function total(stats: Record<string, number>): number {
  return STAT_NAMES.reduce((sum, name) => sum + stats[name], 0);
}

describe('fitStats', () => {
  it('keeps stats that already use the budget', () => {
    const stats = { speed: 18, power: 14, weight: 14, jump: 22, reach: 18, size: 14 };
    expect(fitStats(stats)).toEqual(stats);
  });

  it('scales a wish list to exactly the budget and keeps its shape', () => {
    const stats = fitStats({ speed: 90, power: 90, weight: 20, jump: 40, reach: 30, size: 10 });
    expect(total(stats)).toBe(BUDGET);
    expect(stats.speed).toBe(stats.power);
    expect(stats.speed).toBeGreaterThan(stats.jump);
    expect(stats.jump).toBeGreaterThan(stats.reach);
    expect(stats.reach).toBeGreaterThan(stats.weight);
    expect(stats.weight).toBeGreaterThan(stats.size);
  });

  it('never goes over the cap of one stat', () => {
    const stats = fitStats({ speed: 1, power: 0, weight: 0, jump: 0, reach: 0, size: 500 });
    expect(total(stats)).toBe(BUDGET);
    for (const name of STAT_NAMES) expect(stats[name]).toBeLessThanOrEqual(STAT_MAX[name]);
  });

  it('gives balanced stats when there are none', () => {
    expect(total(fitStats(undefined))).toBe(BUDGET);
    expect(total(fitStats({ speed: 'fast' }))).toBe(BUDGET);
  });
});

// One fairness check takes about a second, because the combo finder plays
// the real fight. So these tests check few characters and get a long limit.
const SLOW = 120_000;

describe('fitCharacter', () => {
  it('does not change a character that is already fair', () => {
    for (const c of roster.slice(0, 2)) {
      const raw = toRaw(c);
      const fit = fitCharacter(raw);
      expect(`${c.name}: ${fit.changes.join(' | ')}`).toBe(`${c.name}: `);
      expect(fit.raw.stats).toEqual(raw.stats);
      expect(fit.raw.moves).toEqual(raw.moves);
      expect(fit.raw.special).toEqual(raw.special);
    }
  }, SLOW);

  it('makes a playable fighter from nothing', () => {
    for (const draft of [undefined, { moves: 'many', stats: [] }]) {
      const fit = fitCharacter(draft);
      expect(fit.report.ok).toBe(true);
      expect(total(fit.raw.stats as Record<string, number>)).toBe(BUDGET);
    }
    // The report must be the report of the file that comes back.
    const fit = fitCharacter(null);
    expect(validateCharacter(fit.raw).errors).toEqual([]);
  }, SLOW);

  it('brings a draft that is much too strong inside the budgets', () => {
    const strong = {
      damage: 30, knockback: 80, growth: 150, angle: [100, 40],
      hitbox: { x: 36, y: 20, w: 80, h: 80 },
      startup: 1, active: 20, recovery: 1,
    };
    const fit = fitCharacter({
      name: 'Too Much',
      author: 'Nobody',
      stats: { speed: 40, power: 40, weight: 40, jump: 40, reach: 40, size: 24 },
      moves: { neutral: strong, side: strong, up: strong, air: strong, down: strong, dash: strong, airUp: strong, airDown: strong },
      special: { template: 'projectile', ...strong, speed: 90, size: 24, life: 120 },
      super: { name: 'EVERYTHING' },
    });
    expect(fit.report.ok).toBe(true);
    expect(fit.changes.length).toBeGreaterThan(0);
    expect(fit.raw.name).toBe('Too Much');
    expect(total(fit.raw.stats as Record<string, number>)).toBe(BUDGET);
  }, SLOW);

  it('cleans the text and the colours', () => {
    const fit = fitCharacter({
      name: '  A very very very long name that does not fit\n\tanywhere  ',
      author: 7,
      colors: { body: 'red', trim: '#ABCDEF' },
      look: { skin: 'light', hair: 'a cloud', outfit: 'suit' },
      super: { name: 'THE LONGEST SUPER NAME IN THE WORLD' },
    });
    expect((fit.raw.name as string).length).toBeLessThanOrEqual(24);
    expect(fit.raw.name).not.toMatch(/\s{2}|\n|\t/);
    expect(fit.raw.author).toBe('A friend');
    expect((fit.raw.colors as { trim: string }).trim).toBe('#abcdef');
    expect(fit.raw.look).toEqual({ skin: 'light', outfit: 'suit' });
    expect(((fit.raw.super as { name: string }).name).length).toBeLessThanOrEqual(20);
    expect(fit.report.ok).toBe(true);
  }, SLOW);

  it('keeps a shout word that the game can read, and drops one that it cannot', () => {
    expect(cleanShout('  coffee   time!!! ')).toBe('COFFEE TIME!');
    expect(cleanShout('Ça va?')).toBe('A VA?');
    expect(cleanShout('@@@')).toBeNull();
    expect(cleanShout(42)).toBeNull();
    const fit = fitCharacter({ name: 'Dana', shout: 'coffee time!!!' });
    expect(fit.raw.shout).toBe('COFFEE TIME!');
    expect(fit.report.character?.shout).toBe('COFFEE TIME!');
    // With no shout, the file has none and the game makes one from the name.
    const plain = fitCharacter({ name: 'Dana', shout: '###' });
    expect(plain.raw.shout).toBeUndefined();
    expect(plain.report.character?.shout).toBe('DANA!');
  }, SLOW);

  it('makes every random draft fair', () => {
    const random = rng(20261129);
    const pick = (min: number, max: number) => Math.round(min + random() * (max - min));
    const move = () => ({
      damage: pick(-5, 40), knockback: pick(-10, 100), growth: pick(-10, 200),
      angle: [pick(-120, 120), pick(-120, 120)],
      hitbox: { x: pick(-60, 60), y: pick(-20, 100), w: pick(0, 100), h: pick(0, 100) },
      startup: pick(0, 50), active: pick(0, 25), recovery: pick(0, 70),
    });
    let ordinary = 0;
    for (let i = 0; i < 6; i++) {
      const template = ['dash', 'leap', 'projectile', 'laser'][pick(0, 3)];
      const draft = {
        name: `Random ${i}`,
        stats: { speed: pick(0, 60), power: pick(0, 60), weight: pick(0, 60), jump: pick(0, 60), reach: pick(0, 60), size: pick(0, 40) },
        moves: {
          neutral: move(), side: move(), up: move(), air: move(),
          ...(random() < 0.6 ? { down: move(), dash: move(), airUp: move(), airDown: move() } : {}),
        },
        special: { template, ...move(), speed: pick(0, 120), size: pick(0, 40), life: pick(0, 200) },
      };
      const fit = fitCharacter(draft);
      expect(`${draft.name}: ${fit.report.errors.join('; ')}`).toBe(`${draft.name}: `);
      expect(total(fit.raw.stats as Record<string, number>)).toBe(BUDGET);
      if (fit.changes.some((line) => line.includes('ordinary attacks'))) ordinary += 1;
    }
    // The last step (ordinary attacks) is a safety net. It must stay rare, or
    // players would get fighters that all play the same.
    expect(ordinary).toBeLessThanOrEqual(1);
  }, SLOW);
});

describe('the photo prompts', () => {
  it('reads an answer with text around the JSON', () => {
    const design = parseDesign(
      'Here is the fighter:\n```json\n' +
        JSON.stringify({
          character: { name: 'Dana', stats: { speed: 30 } },
          sheet: { person: 'a tall person in a red hoodie', background: 'green' },
          story: { idea: 'Throws coffee cups.', moveNames: { side: 'Cup Smash', up: 7 } },
        }) +
        '\n```\nHave fun!',
    );
    expect(design.character.name).toBe('Dana');
    expect(design.sheet.background).toBe('green');
    expect(design.sheet.shin.length).toBeGreaterThan(0);
    expect(design.story.moveNames).toEqual({ side: 'Cup Smash' });
  });

  it('tells the player when the photo cannot be used', () => {
    expect(() => parseDesign('{"problem": "The photo shows no person."}')).toThrow('The photo shows no person.');
    expect(() => parseDesign('I cannot help with that.')).toThrow(PhotoError);
    expect(() => parseDesign('[1, 2]')).toThrow(PhotoError);
  });

  it('writes prompts that hold the name and the background', () => {
    expect(designInstructions('Dana')).toContain('"name": "Dana"');
    expect(designInstructions('Dana')).toContain('"shout": ""');
    const design = parseDesign('{"character": {}, "sheet": {"background": "green"}}');
    const prompt = partsSheetPrompt('Dana', design.sheet);
    expect(prompt).toContain('The character is Dana,');
    expect(prompt).toContain('#00ff00');
    expect(prompt).not.toContain('#ff00ff');
  });
});
