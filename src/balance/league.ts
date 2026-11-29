// Plays every character against every other one and counts the wins.

import type { CharacterDef } from '../sim/character';
import type { MatchConfig } from '../sim/sim';
import type { StageDef } from '../sim/stage';
import { Winner, type SimState } from '../sim/types';

export interface LeagueResult {
  /** One line per pair: who played, and how many each won. */
  pairs: { a: number; b: number; winsA: number; winsB: number }[];
  /** Share of matches each character won, from 0 to 1. */
  winRate: number[];
  matches: number;
  unfinished: number;
  /** Average match length in ticks. */
  averageTicks: number;
}

export function runLeague(
  chars: readonly CharacterDef[],
  stages: readonly StageDef[],
  matchesPerPair: number,
  play: (cfg: MatchConfig, seed: number) => SimState,
  /** Only play the pairs that include this character (by position), to check one fighter quickly. */
  only = -1,
): LeagueResult {
  const wins = chars.map(() => 0);
  const played = chars.map(() => 0);
  const result: LeagueResult = { pairs: [], winRate: [], matches: 0, unfinished: 0, averageTicks: 0 };
  let ticks = 0;

  for (let a = 0; a < chars.length; a++) {
    for (let b = a + 1; b < chars.length; b++) {
      if (only >= 0 && a !== only && b !== only) continue;
      let winsA = 0;
      let winsB = 0;
      for (let n = 0; n < matchesPerPair; n++) {
        // Swap sides every other match, and rotate through the stages.
        const swap = n % 2 === 1;
        const pair = swap ? [chars[b], chars[a]] : [chars[a], chars[b]];
        const stage = stages[(n >> 1) % stages.length];
        const s = play({ stage, chars: pair }, 1000 * (a + 1) + 100 * b + n);
        ticks += s.tick;
        result.matches++;
        if (s.winner === Winner.None) result.unfinished++;
        else if (s.winner !== Winner.Draw) {
          if ((s.winner === Winner.P1) !== swap) winsA++;
          else winsB++;
        }
      }
      wins[a] += winsA;
      wins[b] += winsB;
      played[a] += matchesPerPair;
      played[b] += matchesPerPair;
      result.pairs.push({ a, b, winsA, winsB });
    }
  }
  result.winRate = wins.map((w, i) => (played[i] ? w / played[i] : 0));
  result.averageTicks = result.matches ? ticks / result.matches : 0;
  return result;
}
