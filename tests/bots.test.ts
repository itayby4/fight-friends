// Two very simple bots fight whole matches. This checks that a match can
// really be played from start to finish. It is not a balance test; run
// "npm run league" to see win rates.

import { describe, expect, it } from 'vitest';
import { makeRng, playBotMatch } from '../src/balance/bot';
import { makeSmartBot } from '../src/balance/smartbot';
import { junkyard } from '../src/game/stages/junkyard';
import { scrapper, zippy } from '../src/game/roster';
import { createState, step, type MatchConfig } from '../src/sim/sim';
import { Action, Winner, type SimEvent } from '../src/sim/types';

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

describe('the thinking bot', () => {
  it('uses attack chains, supers and ledges in real matches', () => {
    let chains = 0;
    let supers = 0;
    let ledges = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const cfg: MatchConfig = { stage: junkyard, chars: [scrapper, zippy] };
      const s = createState(cfg);
      const rng = makeRng(seed);
      const bots = [makeSmartBot(0, cfg, rng), makeSmartBot(1, cfg, rng)];
      const events: SimEvent[] = [];
      while (s.winner === Winner.None && s.tick < 9000) {
        events.length = 0;
        step(s, [bots[0](s), bots[1](s)], cfg, events);
        for (const f of s.fighters) {
          // Two moves in one chain means a cancel happened.
          if (f.action === Action.Attack && f.moveFrame === 0 && f.chainUsed & (f.chainUsed - 1)) chains++;
        }
        for (const e of events) {
          if (e.type === 'super') supers++;
          if (e.type === 'ledge') ledges++;
        }
      }
    }
    expect(chains).toBeGreaterThan(0);
    expect(supers).toBeGreaterThan(0);
    expect(ledges).toBeGreaterThan(0);
  }, 120_000);
});
