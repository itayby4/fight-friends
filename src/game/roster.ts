// Finds every character the game can use: the ones in the characters/
// folder, plus the ones made in the creator and saved in this browser. Each
// one must pass the fairness check, the built-in fighters included.

import { validateCharacter } from '../balance/validate';
import type { CharacterDef } from '../sim/character';
import { setClipFolder, setClipPack, type Sheet } from './clips';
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
// The parts pictures of saved characters, by name. They are kept apart from
// the character files, so a character file stays small and stays plain data.
const PICTURE_KEY = 'fight-friends-pictures';

function loadPictures(): Record<string, string> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const map: unknown = JSON.parse(localStorage.getItem(PICTURE_KEY) ?? '{}');
    return typeof map === 'object' && map !== null && !Array.isArray(map) ? (map as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** The parts picture of a saved character, as a data address, or null. */
export function savedPicture(name: string): string | null {
  const picture = loadPictures()[name];
  return typeof picture === 'string' && picture.startsWith('data:image/') ? picture : null;
}

/** Keep or remove the picture of a saved character. Throws when the browser has no room. */
function storePicture(name: string, picture: string | null): void {
  const map = loadPictures();
  if (picture) map[name] = picture;
  else delete map[name];
  try {
    localStorage.setItem(PICTURE_KEY, JSON.stringify(map));
  } catch {
    throw new Error('This browser has no room left for the picture. Delete a saved fighter and try again.');
  }
}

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

/**
 * Save a character in this browser. One with the same name is replaced.
 * `picture` is its parts picture as a data address, or null when it is drawn
 * from the kit. Throws when the browser has no room for the picture.
 */
export function saveCharacter(raw: Record<string, unknown>, picture: string | null = null): void {
  // The picture first: if it does not fit, nothing is saved.
  storePicture(String(raw.name), picture);
  const list = loadSaved().filter((c) => c.name !== raw.name);
  list.push(raw);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  refreshSaved();
}

export function deleteSaved(name: string): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(loadSaved().filter((c) => c.name !== name)));
  storePicture(name, null);
  refreshSaved();
}

/**
 * The video frames of saved characters, by name. They are big, so they live
 * in the browser's database and arrive a moment after the page opens (see
 * packs.ts). `strips` holds the address of the strip of each clip.
 */
const savedClips = new Map<string, { sheet: Sheet; strips: Record<string, string> }>();

/** Give or take away the video frames of a saved character. Call refreshSaved() after it. */
export function setSavedClips(name: string, clips: { sheet: Sheet; strips: Record<string, string> } | null): void {
  if (clips) savedClips.set(name, clips);
  else savedClips.delete(name);
}

/** Rebuild the saved part of the roster. Characters from files stay as they are. */
export function refreshSaved(): void {
  roster.length = fileCount;
  rejected.length = fileRejected;
  // A saved fighter that is now also in the characters folder (it was added
  // to the game) shows once: the folder copy wins.
  const fromFiles = new Set(roster.map((c) => c.name.toLowerCase()));
  for (const raw of loadSaved()) {
    if (fromFiles.has(String(raw.name).toLowerCase())) continue;
    const id = `saved/${String(raw.name)}`;
    add(id, raw);
    const c = byId.get(id);
    const picture = savedPicture(String(raw.name));
    if (c && picture) setPartsSheet(c, picture);
    const clips = savedClips.get(String(raw.name));
    if (c && clips) setClipPack(c, clips.sheet, clips.strips);
  }
}

refreshSaved();

function builtin(id: string): CharacterDef {
  const c = byId.get(id);
  if (!c) throw new Error(`Built-in character "${id}" is missing or not allowed`);
  return c;
}

export const scrapper = builtin('builtin/scrapper');
export const zippy = builtin('builtin/zippy');
