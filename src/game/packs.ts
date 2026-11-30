// Keeps the video frames of fighters that were made in this browser.
//
// A fighter from a photo has about seventeen strips of frames, more than a
// megabyte together. That is too much for the small store that holds the
// character files, so the strips live in the browser's database (IndexedDB),
// one record for each fighter, by name.

import type { Sheet } from './clips';
import { refreshSaved, setSavedClips } from './roster';

export interface ClipPack {
  /** The anim.json of the fighter. */
  sheet: Sheet;
  /** The strip of each clip, as a PNG file, by clip name. */
  strips: Record<string, Blob>;
}

const DB_NAME = 'fight-friends';
const STORE = 'clips';

/** The packs in memory, by fighter name, with the page address of each strip. */
const loaded = new Map<string, { pack: ClipPack; urls: Record<string, string> }>();

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('no database'));
  });
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        tx.oncomplete = () => {
          db.close();
          resolve(request.result);
        };
        tx.onerror = tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error('the database said no'));
        };
      }),
  );
}

/** Put a pack in memory and tell the roster about it. */
function use(name: string, pack: ClipPack): void {
  forget(name);
  const urls: Record<string, string> = {};
  for (const [clip, blob] of Object.entries(pack.strips)) urls[clip] = URL.createObjectURL(blob);
  loaded.set(name, { pack, urls });
  setSavedClips(name, { sheet: pack.sheet, strips: urls });
}

function forget(name: string): void {
  const old = loaded.get(name);
  if (!old) return;
  for (const url of Object.values(old.urls)) URL.revokeObjectURL(url);
  loaded.delete(name);
  setSavedClips(name, null);
}

/** The video frames of a saved fighter, when it has some. */
export function packOf(name: string): ClipPack | null {
  return loaded.get(name)?.pack ?? null;
}

/**
 * Keep the video frames of a fighter, or remove them with `null`. Call it
 * after the character is saved, so the roster shows the frames at once.
 * Throws when the browser has no room.
 */
export async function savePack(name: string, pack: ClipPack | null): Promise<void> {
  if (pack) {
    try {
      await run('readwrite', (store) => store.put(pack, name));
    } catch {
      throw new Error('This browser has no room left for the animations. Delete a saved fighter and try again.');
    }
    use(name, pack);
  } else {
    forget(name);
    try {
      await run('readwrite', (store) => store.delete(name));
    } catch {
      // Nothing to remove, or no database: both are fine.
    }
  }
  refreshSaved();
}

/** Read every pack when the page opens. A browser with no database just has none. */
export async function loadPacks(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const names = await run('readonly', (store) => store.getAllKeys());
    const packs = await run('readonly', (store) => store.getAll());
    names.forEach((name, i) => {
      const pack = packs[i] as ClipPack | undefined;
      if (typeof name === 'string' && pack?.sheet && pack.strips) use(name, pack);
    });
    if (names.length > 0) refreshSaved();
  } catch (e) {
    console.warn('The saved animations could not be read.', e);
  }
}
