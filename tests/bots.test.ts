// Two very simple bots fight whole matches. This checks that a match can
// really be played from start to finish. It is not a balance test; run
// "npm run league" to see win rates.

import { describe, expect, it } from 'vitest';
import { playBotMatch } from '../src/balance/bot';
import { junkyard } from '../src/game/stages/junkyard';
import { scrapper, zippy } from '../src/game/roster';
import type { MatchConfig } from '../src/sim/sim';
import { Winner } from '../src/sim/types';

describe('bot matches', () => {
  it('every match ends with a result', () => {
    for (let seed = 1; seed <= 100; seed++) {
      // Swap sides every other match so the starting side does not matter.
      const cfg: MatchConfig = {
        stage: junkyard,
        chars: seed % 2 === 0 ? [zippy, scrapper] : [scrapper, zippy],
      };
      expect(playBotMatch(cfg, seed).winner).not.toBe(Winner.None);
    }
  });

  it('the same seed gives the same match', () => {
    const cfg: MatchConfig = { stage: junkyard, chars: [scrapper, zippy] };
    expect(playBotMatch(cfg, 7)).toEqual(playBotMatch(cfg, 7));
  });
});
