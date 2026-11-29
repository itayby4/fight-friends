// Bots play every allowed character against every other one and print the
// win rates:
//
//   npm run league                 (40 matches per pair, thinking bots)
//   npm run league -- 100          (100 matches per pair)
//   npm run league -- 200 simple   (200 matches per pair, simple fast bots)
//   npm run league -- 40 Scrapper  (only the pairs with Scrapper, to check one fighter)
//
// Read the result as a signal, not a verdict. A character far above 60% or
// far below 40% deserves a closer look.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { playBotMatch } from '../src/balance/bot';
import { runLeague } from '../src/balance/league';
import { playSmartMatch } from '../src/balance/smartbot';
import { validateCharacter } from '../src/balance/validate';
import { stages } from '../src/game/stages';
import type { CharacterDef } from '../src/sim/character';

const matchesPerPair = Number(process.argv[2] ?? 40);
const simple = process.argv[3] === 'simple';
const onlyName = !simple && process.argv[3] ? process.argv.slice(3).join(' ') : '';
if (!Number.isInteger(matchesPerPair) || matchesPerPair < 2) {
  console.error('Usage: npm run league -- <matches per pair, at least 2> [simple]');
  process.exit(2);
}

function findCharacterFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findCharacterFiles(path));
    else if (entry.name === 'character.json') found.push(path);
  }
  return found.sort();
}

const chars: CharacterDef[] = [];
for (const path of findCharacterFiles('characters')) {
  const report = validateCharacter(JSON.parse(readFileSync(path, 'utf8')));
  if (report.ok && report.character) chars.push(report.character);
  else console.log(`Skipping ${path}: not allowed`);
}

const started = Date.now();
const result = runLeague(
  chars,
  stages.map((s) => s.def),
  matchesPerPair,
  simple ? playBotMatch : playSmartMatch,
  onlyName ? chars.findIndex((c) => c.name.toLowerCase() === onlyName.toLowerCase()) : -1,
);

console.log(`\nPair results (${matchesPerPair} matches each, ${simple ? 'simple' : 'thinking'} bots):`);
for (const p of result.pairs) {
  if (!result.pairs.length) break;
  const percent = Math.round((100 * p.winsA) / matchesPerPair);
  console.log(`  ${chars[p.a].name} vs ${chars[p.b].name}: ${p.winsA} - ${p.winsB}  (${percent}%)`);
}

console.log('\nOverall win rate:');
const order = chars.map((_, i) => i).filter((i) => !onlyName || result.pairs.some((p) => p.a === i || p.b === i)).sort((x, y) => result.winRate[y] - result.winRate[x]);
for (const i of order) {
  const percent = Math.round(100 * result.winRate[i]);
  const flag = percent > 60 ? '  <- too strong?' : percent < 40 ? '  <- too weak?' : '';
  console.log(`  ${chars[i].name.padEnd(14)}${String(percent).padStart(3)}%${flag}`);
}
console.log(`\nAverage match: ${Math.round(result.averageTicks / 60)} seconds of game time.`);
if (result.unfinished > 0) {
  console.log(`${result.unfinished} matches did not finish in ten minutes.`);
}
console.log(`Took ${Math.round((Date.now() - started) / 1000)} seconds to run.`);
