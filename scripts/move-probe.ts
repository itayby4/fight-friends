// Tests whether the move cost formula prices things fairly.
//
//   npm run move-probe            (50 matches per pair)
//   npm run move-probe -- 120
//
// It takes one plain character and makes copies whose moves trade one thing
// for another at the SAME cost: faster but weaker, bigger but weaker, and so
// on. All copies have the same stats. If the formula is fair they should all
// win about half their matches. A copy that wins far more shows that what it
// bought was too cheap.

import { readFileSync } from 'node:fs';
import { moveCost } from '../src/balance/cost';
import { runLeague } from '../src/balance/league';
import { playSmartMatch } from '../src/balance/smartbot';
import { validateCharacter } from '../src/balance/validate';
import { stages } from '../src/game/stages';
import type { CharacterDef, MoveSpec } from '../src/sim/character';

const matchesPerPair = Number(process.argv[2] ?? 50);
const template = JSON.parse(readFileSync('characters/template.json', 'utf8'));
const MOVES = ['neutral', 'side', 'up', 'air'] as const;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** Scale how hard a move hits until it costs the same as the original. */
function matchCost(move: MoveSpec, target: number): MoveSpec {
  let best = move;
  let bestGap = Infinity;
  for (let percent = 20; percent <= 400; percent++) {
    const scaled: MoveSpec = {
      ...move,
      damage: clamp((move.damage * percent) / 100, 1, 30),
      knockback: clamp((move.knockback * percent) / 100, 0, 80),
      growth: clamp((move.growth * percent) / 100, 0, 150),
    };
    const gap = Math.abs(moveCost(scaled) - target);
    if (gap < bestGap) {
      bestGap = gap;
      best = scaled;
    }
  }
  return best;
}

function variant(name: string, change: (m: MoveSpec) => MoveSpec, keepPower = false): CharacterDef {
  const raw = structuredClone(template);
  raw.name = name;
  for (const key of MOVES) {
    const original: MoveSpec = template.moves[key];
    const changed = change(structuredClone(original));
    raw.moves[key] = keepPower ? changed : matchCost(changed, moveCost(original));
  }
  const report = validateCharacter(raw);
  if (!report.character) throw new Error(`${name}: ${report.errors.join('; ')}`);
  if (!report.ok) console.log(`  (note: "${name}" breaks a rule: ${report.errors[0]})`);
  return report.character;
}

const chars = [
  variant('plain', (m) => m),
  variant('faster, weaker', (m) => ({
    ...m,
    startup: clamp(m.startup * 0.55, 1, 40),
    recovery: clamp(m.recovery * 0.7, 1, 60),
  })),
  variant('slower, stronger', (m) => ({
    ...m,
    startup: clamp(m.startup * 1.7, 1, 40),
    recovery: clamp(m.recovery * 1.4, 1, 60),
  })),
  variant('bigger box, weaker', (m) => ({
    ...m,
    hitbox: { ...m.hitbox, w: clamp(m.hitbox.w * 1.5, 4, 80), h: clamp(m.hitbox.h * 1.4, 4, 80) },
  })),
  variant('smaller box, stronger', (m) => ({
    ...m,
    hitbox: { ...m.hitbox, w: clamp(m.hitbox.w * 0.7, 4, 80), h: clamp(m.hitbox.h * 0.7, 4, 80) },
  })),
  variant('longer active, weaker', (m) => ({ ...m, active: clamp(m.active * 2.5, 1, 20) })),
  variant('longer reach, weaker', (m) => ({
    ...m,
    hitbox: { ...m.hitbox, x: clamp(m.hitbox.x * 1.9 + 4, -40, 36) },
  })),
  // Power spent differently: more damage and less launch, or the other way.
  variant(
    'damage over launch',
    (m) => ({
      ...m,
      damage: clamp(m.damage * 1.5, 1, 30),
      growth: clamp(m.growth * 0.6, 0, 150),
    }),
  ),
  variant(
    'launch over damage',
    (m) => ({
      ...m,
      damage: clamp(m.damage * 0.6, 1, 30),
      growth: clamp(m.growth * 1.5, 0, 150),
    }),
  ),
];

const started = Date.now();
const result = runLeague(
  chars,
  stages.map((s) => s.def),
  matchesPerPair,
  playSmartMatch,
);

console.log(`Move probe, ${matchesPerPair} matches per pair. Same stats, same move cost.\n`);
const order = chars.map((_, i) => i).sort((x, y) => result.winRate[y] - result.winRate[x]);
for (const i of order) {
  const percent = Math.round(100 * result.winRate[i]);
  const total = MOVES.reduce((sum, key) => sum + moveCost(chars[i].spec.moves[key]), 0);
  const flag = percent > 58 ? '  <- too cheap?' : percent < 42 ? '  <- too dear?' : '';
  console.log(
    `  ${chars[i].name.padEnd(24)}${String(percent).padStart(3)}%   (moves cost ${(total / 10).toFixed(1)})${flag}`,
  );
}
console.log(`\nAverage match: ${Math.round(result.averageTicks / 60)} seconds of game time.`);
console.log(`Took ${Math.round((Date.now() - started) / 1000)} seconds to run.`);
