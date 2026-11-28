// Tests whether the six stats are worth the same.
//
//   npm run stat-probe            (60 matches per pair)
//   npm run stat-probe -- 150
//
// It builds one plain character, then seven copies: one balanced, and six
// that each move 12 points into a single stat. They all use the same moves,
// so any difference in win rate comes from the stats alone. If the "speed"
// copy wins far more than the others, a point of speed is worth too much.

import { readFileSync } from 'node:fs';
import { runLeague } from '../src/balance/league';
import { playSmartMatch } from '../src/balance/smartbot';
import { stages } from '../src/game/stages';
import { loadCharacter, STAT_MAX, STAT_NAMES, type CharacterDef } from '../src/sim/character';

const matchesPerPair = Number(process.argv[2] ?? 60);
const template = JSON.parse(
  readFileSync('characters/template.json', 'utf8'),
);

const BASE = { speed: 17, power: 17, weight: 17, jump: 17, reach: 17, size: 15 };
const BOOST = 12;

function variant(name: string, boosted: string | null): CharacterDef {
  const stats: Record<string, number> = { ...BASE };
  if (boosted) {
    // Take the boost evenly from the other five stats.
    const others = STAT_NAMES.filter((s) => s !== boosted);
    stats[boosted] = Math.min(STAT_MAX[boosted as keyof typeof STAT_MAX], stats[boosted] + BOOST);
    let owed = stats[boosted] - BASE[boosted as keyof typeof BASE];
    let i = 0;
    while (owed > 0) {
      stats[others[i % others.length]]--;
      owed--;
      i++;
    }
  }
  return loadCharacter({ ...template, name, stats });
}

const chars = [variant('balanced', null), ...STAT_NAMES.map((s) => variant(`+${s}`, s))];

const started = Date.now();
const result = runLeague(
  chars,
  stages.map((s) => s.def),
  matchesPerPair,
  playSmartMatch,
);

console.log(`Stat probe, ${matchesPerPair} matches per pair. Same moves, different stats.\n`);
const order = chars.map((_, i) => i).sort((x, y) => result.winRate[y] - result.winRate[x]);
for (const i of order) {
  const percent = Math.round(100 * result.winRate[i]);
  const s = chars[i].stats;
  const spread = STAT_NAMES.map((n) => s[n]).join('/');
  const flag = percent > 58 ? '  <- worth too much?' : percent < 42 ? '  <- worth too little?' : '';
  console.log(`  ${chars[i].name.padEnd(10)}${String(percent).padStart(3)}%   (${spread})${flag}`);
}
console.log(`\nAverage match: ${Math.round(result.averageTicks / 60)} seconds of game time.`);
console.log(`Took ${Math.round((Date.now() - started) / 1000)} seconds to run.`);
