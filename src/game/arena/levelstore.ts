// The arena levels that a player made in the workshop. They live in this
// browser only, in one localStorage entry. A friend gets a level as a code
// (see levelToCode), not from this store.

import { cleanLevel } from '../../arena/levels';
import type { LevelDef } from '../../arena/types';

const KEY = 'fight-friends-levels';

/** True when an entry has the shape of a level. cleanLevel repairs the rest. */
function looksLikeLevel(value: unknown): value is LevelDef {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const o = value as Record<string, unknown>;
  return typeof o.name === 'string' && Array.isArray(o.rows) && o.rows.every((row) => typeof row === 'string');
}

function write(levels: LevelDef[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(levels));
  } catch {
    // No storage, or it is full: the level is not saved. The workshop checks.
  }
}

/** The saved levels, in the order they were first saved. Broken entries are left out. */
export function loadSavedLevels(): LevelDef[] {
  let text: string | null = null;
  try {
    text = localStorage.getItem(KEY);
  } catch {
    return [];
  }
  if (!text) return [];
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const levels: LevelDef[] = [];
  const names = new Set<string>();
  for (const entry of data) {
    if (!looksLikeLevel(entry)) continue;
    const level = cleanLevel(entry);
    // Two entries with one name: the first one counts.
    if (names.has(level.name)) continue;
    names.add(level.name);
    levels.push(level);
  }
  return levels;
}

/** Save a level. A saved level with the same name is replaced. */
export function saveLevel(def: LevelDef): void {
  const level = cleanLevel(def);
  const levels = loadSavedLevels();
  const at = levels.findIndex((l) => l.name === level.name);
  if (at >= 0) levels[at] = level;
  else levels.push(level);
  write(levels);
}

/** Delete the saved level with this name. Nothing happens when there is none. */
export function deleteSavedLevel(name: string): void {
  const levels = loadSavedLevels();
  const left = levels.filter((l) => l.name !== name);
  if (left.length !== levels.length) write(left);
}
