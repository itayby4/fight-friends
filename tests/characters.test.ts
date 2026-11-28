// Every character that ships with the game must pass the fairness check.
// If a rule change makes one of them illegal, this test says which and why.

import { describe, expect, it } from 'vitest';
import templateJson from '../characters/template.json';
import { validateCharacter } from '../src/balance/validate';
import { rejected, roster } from '../src/game/roster';
import { BUDGET, STAT_NAMES } from '../src/sim/character';

describe('the characters in the repo', () => {
  it('are all allowed', () => {
    expect(rejected).toEqual([]);
    expect(roster.length).toBeGreaterThanOrEqual(3);
  });

  it('all spend exactly the stat budget', () => {
    for (const c of roster) {
      const total = STAT_NAMES.reduce((sum, name) => sum + c.stats[name], 0);
      expect(`${c.name}: ${total}`).toBe(`${c.name}: ${BUDGET}`);
    }
  });

  it('have different names', () => {
    const names = roster.map((c) => c.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it('the template for new characters is fair', () => {
    expect(validateCharacter(templateJson).errors).toEqual([]);
  });
});
