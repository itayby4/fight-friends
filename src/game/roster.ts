// Finds every character the game can use: the ones in the characters/
// folder, plus the ones made in the creator and saved in this browser. Each
// one must pass the fairness check, the built-in fighters included.

import { validateCharacter } from '../balance/validate';
import type { CharacterDef } from '../sim/character';
import { setClipFolder } from './clips';
import { setPartsSheet } from './puppet';

const files = import.meta.glob<unknown>('../../characters/**/character.json', {
  eager: true,
  import: 'default',
});

// A character folder may also hold a parts.png: a picture of its body parts
// that the game animates like a puppet (see puppet.ts).
const sheetFiles = import.meta.glob<string>('../../characters/**/parts.png', {
  eager: true,
  query: '?url',
  import: 'default',
});
const sheetById = new Map<string, string>();
for (const path of Object.keys(sheetFiles)) {
  sheetById.set(path.replace(/^.*\/characters\//, '').replace(/\/parts\.png$/, ''), sheetFiles[path]);
}

/** Every allowed character, built-in ones first. */
export const roster: CharacterDef[] = [];
/** Characters that were left out, and why. */
export const rejected: { id: string; errors: string[] }[] = [];

const byId = new Map<string, CharacterDef>();

function add(id: string, raw: unknown): void {
  const report = validateCharacter(raw);
  if (report.ok && report.character) {
    roster.push(report.character);
    byId.set(id, report.character);
    const sheet = sheetById.get(id);
    if (sheet) setPartsSheet(report.character, sheet);
    // Video frames, if the folder has an anim/ folder (see clips.ts).
    setClipFolder(report.character, id);
  } else {
    rejected.push({ id, errors: report.errors });
    console.warn(`Character "${id}" is not allowed:\n  ${report.errors.join('\n  ')}`);
  }
}

for (const path of Object.keys(files).sort()) {
  // "../../characters/builtin/zippy/character.json" becomes "builtin/zippy".
  add(path.replace(/^.*\/characters\//, '').replace(/\/character\.json$/, ''), files[path]);
}
const fileCount = roster.length;
const fileRejected = rejected.length;

const STORAGE_KEY = 'fight-friends-characters';

/** The raw character files saved in this browser. */
export function loadSaved(): Record<string, unknown>[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const list: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(list) ? (list as Record<string, unknown>[]) : [];
  } catch {
    return [];
  }
}

/** Save a character in this browser. One with the same name is replaced. */
export function saveCharacter(raw: Record<string, unknown>): void {
  const list = loadSaved().filter((c) => c.name !== raw.name);
  list.push(raw);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  refreshSaved();
}

export function deleteSaved(name: string): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(loadSaved().filter((c) => c.name !== name)));
  refreshSaved();
}

/** Rebuild the saved part of the roster. Characters from files stay as they are. */
export function refreshSaved(): void {
  roster.length = fileCount;
  rejected.length = fileRejected;
  for (const raw of loadSaved()) add(`saved/${String(raw.name)}`, raw);
}

refreshSaved();

function builtin(id: string): CharacterDef {
  const c = byId.get(id);
  if (!c) throw new Error(`Built-in character "${id}" is missing or not allowed`);
  return c;
}

export const scrapper = builtin('builtin/scrapper');
export const zippy = builtin('builtin/zippy');
