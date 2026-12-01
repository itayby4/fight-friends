// Four hard computer fighters play rounds on every built-in arena level, and
// the script prints how the rounds went:
//
//   npm run arena-league            (40 rounds on each level)
//   npm run arena-league -- 100     (100 rounds on each level)
//
// For each level: the average round length, the draws, and the takedowns of
// each weapon. Then, for all levels: the share of the takedowns of each
// weapon, and its takedowns for each place where it waits, next to the
// average. A weapon with more than 1.5 times the
// average for each place where it waits is flagged: it may be too strong.
//
// Read the result as a signal, not a verdict. The computer fighters do not
// play like people.

import { pathToFileURL } from 'node:url';
import { LEVELS } from '../src/arena/levels';
import { createArena, stepArena } from '../src/arena/sim';
import type { ArenaConfig, ArenaEvent, LevelDef } from '../src/arena/types';
import { ANY_WEAPON, WEAPONS } from '../src/arena/weapons';

/** The weapons that can take a fighter out. The others push, knock over or protect. */
export const KILLERS = ['n', 'a', 's', 'v', 'k', 'b', 'r'];
/** A weapon with more than this many times the average takedowns for each place is flagged. */
export const FLAG_AT = 1.5;
const TICKS_PER_SECOND = 60;
/** A round that never ends would stop the league: this is far more than the round limit. */
const MAX_TICKS_PER_ROUND = 60 * 60 * 5;

export interface LevelResult {
  name: string;
  rounds: number;
  /** The sum of the round lengths, in ticks. */
  ticks: number;
  draws: number;
  /** Takedowns by cause: a weapon letter, 'x' for a turret, or 'fall'. */
  downs: Record<string, number>;
}

export interface LeagueResult {
  levels: LevelResult[];
  /** Takedowns of all levels together, by cause. */
  downs: Record<string, number>;
  /** For each weapon that can take a fighter out: its share of the weapon takedowns, and its takedowns for each place over the average for each place. */
  shares: { kind: string; name: string; downs: number; share: number; ratio: number; pads: number; flagged: boolean }[];
}

/** Play `rounds` rounds on one level with four hard computer fighters. */
export function playLevel(level: LevelDef, rounds: number, seed: number): LevelResult {
  const cfg: ArenaConfig = {
    players: 4,
    bots: [3, 3, 3, 3],
    levels: [level],
    seed,
    // No match end and no score screen: only rounds.
    target: 1_000_000,
    scoreEvery: 1_000_000,
  };
  const state = createArena(cfg);
  const result: LevelResult = { name: level.name, rounds: 0, ticks: 0, draws: 0, downs: {} };
  const events: ArenaEvent[] = [];
  let sinceWin = 0;
  while (result.rounds < rounds) {
    events.length = 0;
    stepArena(state, cfg, [], events);
    sinceWin++;
    for (const e of events) {
      if (e.type === 'down') {
        const kind = e.kind ?? '?';
        result.downs[kind] = (result.downs[kind] ?? 0) + 1;
      } else if (e.type === 'win') {
        result.rounds++;
        result.ticks += state.roundTick;
        if (e.p < 0) result.draws++;
        sinceWin = 0;
      }
    }
    if (sinceWin > MAX_TICKS_PER_ROUND) throw new Error(`${level.name}: a round did not end`);
  }
  return result;
}

/**
 * How many places a weapon waits on, over all the levels. A "?" place counts
 * as a part of a place for each weapon it can become.
 */
function padsOf(levels: readonly LevelDef[], kind: string): number {
  const count = (ch: string) => levels.reduce((sum, l) => sum + l.rows.join('').split(ch).length - 1, 0);
  const any = ANY_WEAPON.includes(kind) ? count('?') / ANY_WEAPON.length : 0;
  return count(kind) + any;
}

/** Play the league on `levels` (the built-in levels by default). */
export function runArenaLeague(roundsPerLevel: number, levels: readonly LevelDef[] = LEVELS, seed = 1): LeagueResult {
  const results = levels.map((level, i) => playLevel(level, roundsPerLevel, seed + i * 7919));
  const downs: Record<string, number> = {};
  for (const r of results) for (const [kind, n] of Object.entries(r.downs)) downs[kind] = (downs[kind] ?? 0) + n;
  const total = KILLERS.reduce((sum, k) => sum + (downs[k] ?? 0), 0);
  const allPads = KILLERS.reduce((sum, k) => sum + padsOf(levels, k), 0);
  // A weapon on more places is found more often, so compare takedowns for each place.
  const perPad = allPads > 0 ? total / allPads : 0;
  const shares = KILLERS.map((kind) => {
    const n = downs[kind] ?? 0;
    const share = total > 0 ? n / total : 0;
    const pads = padsOf(levels, kind);
    const ratio = pads > 0 && perPad > 0 ? n / pads / perPad : 0;
    return { kind, name: WEAPONS[kind].name, downs: n, share, ratio, pads: Math.round(pads * 10) / 10, flagged: ratio > FLAG_AT };
  });
  return { levels: results, downs, shares };
}

const percent = (x: number): string => `${Math.round(x * 100)}%`;

/** A cause of a takedown, in words. */
function causeName(kind: string): string {
  if (kind === 'fall') return 'FALL';
  if (kind === 'x') return 'TURRET';
  return WEAPONS[kind]?.name ?? kind.toUpperCase();
}

/** The lines that the script prints. */
export function formatLeague(result: LeagueResult): string[] {
  const lines: string[] = [];
  for (const r of result.levels) {
    const seconds = r.rounds > 0 ? r.ticks / r.rounds / TICKS_PER_SECOND : 0;
    const byCause = Object.entries(r.downs)
      .sort((a, b) => b[1] - a[1])
      .map(([kind, n]) => `${causeName(kind)} ${n}`)
      .join(', ');
    lines.push(`${r.name.padEnd(14)} ${r.rounds} rounds, ${seconds.toFixed(1)} s a round, ${r.draws} draws`);
    lines.push(`  takedowns: ${byCause || 'none'}`);
  }
  const weaponDowns = result.shares.reduce((sum, s) => sum + s.downs, 0);
  lines.push('');
  lines.push(`Weapon takedowns, all levels (${weaponDowns}). "x" is the takedowns for each place, against the average:`);
  for (const s of [...result.shares].sort((a, b) => b.share - a.share)) {
    const flag = s.flagged ? `  <- more than ${FLAG_AT} times the average` : '';
    lines.push(`  ${s.name.padEnd(15)}${String(s.downs).padStart(5)}  ${percent(s.share).padStart(4)}  ${s.ratio.toFixed(2)}x  ${String(s.pads).padStart(2)} pads${flag}`);
  }
  const other = Object.entries(result.downs).filter(([kind]) => !KILLERS.includes(kind));
  if (other.length > 0) lines.push(`Other takedowns: ${other.map(([kind, n]) => `${causeName(kind)} ${n}`).join(', ')}`);
  return lines;
}

// Run the league only when this file is run directly, not when a test imports it.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rounds = Number(process.argv[2] ?? 40);
  if (!Number.isInteger(rounds) || rounds < 1) {
    console.error('Usage: npm run arena-league -- <rounds per level, at least 1>');
    process.exit(2);
  }
  const started = Date.now();
  const result = runArenaLeague(rounds);
  console.log(`\nArena league: 4 hard computer fighters, ${rounds} rounds on each of ${result.levels.length} levels.\n`);
  for (const line of formatLeague(result)) console.log(line);
  console.log(`\nTook ${Math.round((Date.now() - started) / 1000)} seconds to run.`);
}
