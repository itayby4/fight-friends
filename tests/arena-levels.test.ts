// The arena levels: the built-in levels are fair, level codes work, the check
// finds the usual faults, the workshop's level store works, and the scripts
// for the league and the level check run.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkLevel } from '../src/arena/check';
import { buildLevel, cleanLevel, emptyLevel, LEVELS, levelFromCode, levelToCode } from '../src/arena/levels';
import type { LevelDef } from '../src/arena/types';
import { deleteSavedLevel, loadSavedLevels, saveLevel } from '../src/game/arena/levelstore';
import { formatLeague, KILLERS, runArenaLeague } from '../scripts/arena-league';
import { checkLevels } from '../scripts/check-level';

/** The floor of the empty level, with these pieces on it. */
function floorLevel(pieces: [number, number, string][]): LevelDef {
  return buildLevel('TEST', 'junkyard', [[19, 0, '#'.repeat(40)], [20, 0, '#'.repeat(40)], [21, 0, '#'.repeat(40)], ...pieces]);
}

describe('the built-in levels', () => {
  it('are all fair', () => {
    expect(LEVELS.length).toBe(8);
    for (const level of LEVELS) {
      const report = checkLevel(level);
      expect(`${level.name}: ${report.errors.join('; ')}`).toBe(`${level.name}: `);
      expect(report.ok).toBe(true);
    }
  });

  it('give the same level back from their code', () => {
    for (const level of [...LEVELS, emptyLevel()]) {
      const code = levelToCode(level);
      expect(code.startsWith('FFL1:')).toBe(true);
      expect(levelFromCode(code)).toEqual(cleanLevel(level));
      // A code that was pasted with spaces around it works too.
      expect(levelFromCode(`  ${code}\n`)).toEqual(cleanLevel(level));
    }
  });
});

describe('level codes', () => {
  it('gives null for text that is not a level code', () => {
    const good = levelToCode(LEVELS[0]);
    const bad = [
      '',
      'hello',
      good.replace('FFL1', 'FFL2'),
      good.replace('JUNKYARD 01', 'junkyard 01'),
      // Too few tiles, and too many.
      'FFL1:junkyard:SHORT:5#',
      'FFL1:junkyard:LONG:881#',
      // A letter that no level may have.
      'FFL1:junkyard:ODD:880Z',
      // A count with no letter after it.
      'FFL1:junkyard:ODD:880',
    ];
    for (const code of bad) expect(levelFromCode(code)).toBeNull();
  });

  it('makes an unknown look into the junkyard', () => {
    expect(levelFromCode(levelToCode(LEVELS[0]).replace(':junkyard:', ':moon:'))?.theme).toBe('junkyard');
  });
});

describe('the level check', () => {
  it('passes the empty level of the workshop', () => {
    expect(checkLevel(emptyLevel()).errors).toEqual([]);
  });

  it('fails a level with one start point', () => {
    const report = checkLevel(floorLevel([[18, 4, 'S'], [18, 9, 'n']]));
    expect(report.ok).toBe(false);
    expect(report.errors).toContain('it needs at least 2 start points; it has 1');
  });

  it('fails a level with no weapon', () => {
    const report = checkLevel(floorLevel([[18, 4, 'S'], [18, 14, 'S'], [18, 25, 'S'], [18, 35, 'S'], [18, 20, 'c']]));
    expect(report.ok).toBe(false);
    expect(report.errors).toContain('it needs at least one weapon');
  });

  it('fails a level with a weapon that nobody can reach', () => {
    // A platform at the top of the screen: far more than one jump above the floor.
    const report = checkLevel(floorLevel([[18, 4, 'S'], [18, 14, 'S'], [18, 25, 'S'], [18, 35, 'S'], [18, 9, 'n'], [18, 30, 'n'], [3, 18, '===='], [2, 19, 'r']]));
    expect(report.ok).toBe(false);
    expect(report.errors).toContain('no start point can reach the weapon at column 20, row 3');
  });

  it('fails a level where one start point is much farther from a weapon', () => {
    const report = checkLevel(floorLevel([[18, 4, 'S'], [18, 14, 'S'], [18, 25, 'S'], [18, 35, 'S'], [18, 9, 'n']]));
    expect(report.ok).toBe(false);
    expect(report.nearest).toEqual([5, 5, 16, 26]);
    expect(report.errors.some((e) => /^start point 4 is 21 steps farther from a weapon than start point 1; the limit is 8$/.test(e))).toBe(true);
  });

  it('fails a level with a weapon right next to a start point', () => {
    const report = checkLevel(floorLevel([[18, 4, 'S'], [18, 14, 'S'], [18, 25, 'S'], [18, 35, 'S'], [18, 5, 'n'], [18, 15, 'n'], [18, 26, 'n'], [18, 36, 'n']]));
    expect(report.ok).toBe(false);
    expect(report.errors.some((e) => e.includes('right next to a start point'))).toBe(true);
  });
});

describe('the level store of the workshop', () => {
  function fakeStorage(start: Record<string, string> = {}): Storage {
    const data = new Map(Object.entries(start));
    return {
      get length() {
        return data.size;
      },
      clear: () => data.clear(),
      getItem: (key: string) => data.get(key) ?? null,
      key: (i: number) => [...data.keys()][i] ?? null,
      removeItem: (key: string) => void data.delete(key),
      setItem: (key: string, value: string) => void data.set(key, String(value)),
    };
  }
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves a level, replaces a level with the same name, and deletes it', () => {
    vi.stubGlobal('localStorage', fakeStorage());
    expect(loadSavedLevels()).toEqual([]);
    const a = { ...emptyLevel(), name: 'my yard' };
    saveLevel(a);
    expect(loadSavedLevels().map((l) => l.name)).toEqual(['MY YARD']);

    const changed = cleanLevel(a);
    changed.rows[10] = '='.repeat(40);
    saveLevel(changed);
    const saved = loadSavedLevels();
    expect(saved.length).toBe(1);
    expect(saved[0].rows[10]).toBe('='.repeat(40));

    saveLevel({ ...LEVELS[2], name: 'ROOF TWO' });
    expect(loadSavedLevels().map((l) => l.name)).toEqual(['MY YARD', 'ROOF TWO']);
    deleteSavedLevel('MY YARD');
    expect(loadSavedLevels().map((l) => l.name)).toEqual(['ROOF TWO']);
    deleteSavedLevel('NOT THERE');
    expect(loadSavedLevels().length).toBe(1);
  });

  it('skips broken entries, and cleans the good ones', () => {
    const good = { name: 'good one', theme: 'rooftop', rows: emptyLevel().rows.map((r) => r.replace(/\./g, 'Z')) };
    vi.stubGlobal('localStorage', fakeStorage({ 'fight-friends-levels': JSON.stringify([{ name: 'X', rows: 'nope' }, 5, null, good]) }));
    const levels = loadSavedLevels();
    expect(levels.length).toBe(1);
    expect(levels[0].name).toBe('GOOD ONE');
    expect(levels[0].theme).toBe('rooftop');
    // Unknown letters become empty tiles.
    expect(levels[0].rows).toEqual(emptyLevel().rows);

    vi.stubGlobal('localStorage', fakeStorage({ 'fight-friends-levels': '{not json' }));
    expect(loadSavedLevels()).toEqual([]);
  });

  it('does not throw when the browser has no storage, or refuses it', () => {
    expect(loadSavedLevels()).toEqual([]);
    expect(() => saveLevel(emptyLevel())).not.toThrow();
    expect(() => deleteSavedLevel('MY LEVEL')).not.toThrow();
    const refusing = fakeStorage();
    refusing.getItem = () => {
      throw new Error('blocked');
    };
    refusing.setItem = () => {
      throw new Error('full');
    };
    vi.stubGlobal('localStorage', refusing);
    expect(loadSavedLevels()).toEqual([]);
    expect(() => saveLevel(emptyLevel())).not.toThrow();
  });
});

describe('the scripts', () => {
  it('play a short league with four hard computer fighters', () => {
    const result = runArenaLeague(2, LEVELS.slice(0, 2));
    expect(result.levels.map((l) => l.rounds)).toEqual([2, 2]);
    for (const level of result.levels) {
      expect(level.ticks).toBeGreaterThan(0);
      expect(level.draws).toBeLessThanOrEqual(2);
    }
    expect(result.shares.map((s) => s.kind)).toEqual(KILLERS);
    const weaponDowns = result.shares.reduce((sum, s) => sum + s.downs, 0);
    if (weaponDowns > 0) expect(result.shares.reduce((sum, s) => sum + s.share, 0)).toBeCloseTo(1);
    const lines = formatLeague(result);
    expect(lines[0]).toMatch(/^JUNKYARD 01 +2 rounds, \d+\.\d s a round, \d draws$/);
    expect(lines.some((l) => l.startsWith('Weapon takedowns, all levels'))).toBe(true);
  }, 120_000);

  it('check all built-in levels, or one level code', () => {
    const all = checkLevels([]);
    expect(all.ok).toBe(true);
    expect(all.lines.filter((l) => l.startsWith('FAIR')).length).toBe(8);
    expect(checkLevels([levelToCode(LEVELS[3])]).ok).toBe(true);
    const unfair = checkLevels([levelToCode(floorLevel([[18, 4, 'S'], [18, 9, 'n']]))]);
    expect(unfair.ok).toBe(false);
    expect(unfair.lines[0]).toMatch(/^NOT FAIR/);
    expect(unfair.lines.some((l) => l.includes('at least 2 start points'))).toBe(true);
    expect(checkLevels(['not a code']).ok).toBe(false);
  });
});
