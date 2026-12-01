// The level check: like the fairness check for characters, but for arena
// levels. A level must give every start point a fair run to a weapon.
//
// The check makes a map of where a fighter can stand and how it can get from
// one place to another: walk, fall, drop through a thin platform, or jump up
// to four tiles and across up to five. Then it counts the steps from each
// start point to its nearest weapon. A step up counts double, because a
// climb is slower than a walk.

import { parseLevel } from './levels';
import { costsFrom, navOf } from './nav';
import { COLS, ROWS, type LevelDef } from './types';
import { isWeapon } from './weapons';

/** The most steps one start point may be farther from a weapon than another. */
export const FAIR_SPREAD = 8;
/** Start points closer than this many tiles on one row are too close. */
export const MIN_SPAWN_GAP = 4;
export { JUMP_ACROSS, JUMP_UP } from './nav';

export interface LevelReport {
  ok: boolean;
  errors: string[];
  warnings: string[];
  spawns: number;
  weapons: number;
  /** Steps from each start point to its nearest weapon (-1: none can be reached). */
  nearest: number[];
}

interface Cell {
  col: number;
  row: number;
}

/** The map of standing places and the moves between them (see nav.ts). */
export function standMap(def: LevelDef): {
  tiles: number[];
  canStand: (col: number, row: number) => boolean;
  costs: (from: Cell) => Map<number, number>;
} {
  const { tiles } = parseLevel(def);
  const nav = navOf(tiles);
  const canStand = (col: number, row: number): boolean =>
    col >= 0 && col < COLS && row >= 0 && row < ROWS && nav.stand[row * COLS + col] === 1;
  const costs = (from: Cell): Map<number, number> => costsFrom(nav, from.row * COLS + from.col);
  return { tiles, canStand, costs };
}

/** Check a level. A level that is not ok should not be played. */
export function checkLevel(def: LevelDef): LevelReport {
  const report: LevelReport = { ok: false, errors: [], warnings: [], spawns: 0, weapons: 0, nearest: [] };
  if (!def || !Array.isArray(def.rows) || def.rows.length !== ROWS || def.rows.some((r) => r.length !== COLS)) {
    report.errors.push(`a level must have ${ROWS} rows of ${COLS} tiles`);
    return report;
  }
  const spawns: Cell[] = [];
  const weapons: Cell[] = [];
  def.rows.forEach((row, r) => {
    for (let col = 0; col < COLS; col++) {
      if (row[col] === 'S') spawns.push({ col, row: r });
      if (isWeapon(row[col])) weapons.push({ col, row: r });
    }
  });
  report.spawns = spawns.length;
  report.weapons = weapons.length;
  if (spawns.length < 2) report.errors.push(`it needs at least 2 start points; it has ${spawns.length}`);
  else if (spawns.length < 4) report.warnings.push(`with ${spawns.length} start points, only ${spawns.length} can play`);
  if (spawns.length > 8) report.errors.push(`it may have at most 8 start points; it has ${spawns.length}`);
  if (weapons.length === 0) report.errors.push('it needs at least one weapon');
  if (report.errors.length > 0) return report;

  const map = standMap(def);
  spawns.forEach((s, i) => {
    if (!map.canStand(s.col, s.row)) report.errors.push(`start point ${i + 1} has no floor under it, or no room above it`);
  });
  weapons.forEach((w) => {
    if (!map.canStand(w.col, w.row)) {
      report.errors.push(`the weapon at column ${w.col + 1}, row ${w.row + 1} has no floor under it`);
    }
  });
  for (let i = 0; i < spawns.length; i++) {
    for (let j = i + 1; j < spawns.length; j++) {
      const a = spawns[i];
      const b = spawns[j];
      if (a.row === b.row && Math.abs(a.col - b.col) < MIN_SPAWN_GAP) {
        report.errors.push(`start points ${i + 1} and ${j + 1} are closer than ${MIN_SPAWN_GAP} tiles`);
      }
    }
  }
  if (report.errors.length > 0) return report;

  const fromSpawn = spawns.map((s) => map.costs(s));
  const key = (c: Cell) => c.row * COLS + c.col;
  report.nearest = fromSpawn.map((reach) => {
    let best = Infinity;
    for (const w of weapons) best = Math.min(best, reach.get(key(w)) ?? Infinity);
    return best === Infinity ? -1 : Math.round(best / 2);
  });
  report.nearest.forEach((n, i) => {
    if (n < 0) report.errors.push(`start point ${i + 1} cannot reach any weapon`);
  });
  weapons.forEach((w) => {
    if (!fromSpawn.some((reach) => reach.has(key(w)))) {
      report.errors.push(`no start point can reach the weapon at column ${w.col + 1}, row ${w.row + 1}`);
    }
  });
  // Two start points that cannot reach each other split the level in two
  // parts, and a round there may never end.
  for (let i = 0; i < spawns.length; i++) {
    for (let j = i + 1; j < spawns.length; j++) {
      if (!fromSpawn[i].has(key(spawns[j])) && !fromSpawn[j].has(key(spawns[i]))) {
        report.errors.push(`start points ${i + 1} and ${j + 1} cannot reach each other`);
      }
    }
  }
  const known = report.nearest.filter((n) => n >= 0);
  if (known.length === report.nearest.length && known.length > 0) {
    const lo = Math.min(...known);
    const hi = Math.max(...known);
    if (lo <= 1) report.errors.push('a weapon is right next to a start point: that player gets it first every time');
    if (hi - lo > FAIR_SPREAD) {
      report.errors.push(
        `start point ${known.indexOf(hi) + 1} is ${hi - lo} steps farther from a weapon than start point ` +
          `${known.indexOf(lo) + 1}; the limit is ${FAIR_SPREAD}`,
      );
    }
  }
  report.ok = report.errors.length === 0;
  return report;
}

/** One line for the workshop and the command line. */
export function describeReport(report: LevelReport): string {
  const many = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const parts = [many(report.spawns, 'start point'), many(report.weapons, 'weapon')];
  const known = report.nearest.filter((n) => n >= 0);
  if (known.length > 0) parts.push(`nearest weapon ${Math.min(...known)} to ${Math.max(...known)} steps`);
  return parts.join(' · ');
}
