// Talks to the forge server (server/forge.ts), which turns a photo of a
// player into a fighter. The server works for some minutes, so the game
// starts a job and then asks how it goes (see maker.ts for the screens).
//
// The address of the server comes from the build setting VITE_FORGE_URL, or
// from "?forge=http://..." in the page address while testing.

import type { ClipKey, ForgeInfo, JobView } from '../forge/job';

function findServer(): string | null {
  const fromPage = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('forge') : null;
  const fromBuild = import.meta.env.VITE_FORGE_URL as string | undefined;
  const url = fromPage || fromBuild || '';
  return /^https?:\/\//.test(url) ? url.replace(/\/+$/, '') : null;
}

/** The forge server's address, or null when there is none. */
export const forgeServer: string | null = findServer();

/** The longest side of the photo that is sent, in pixels. */
const PHOTO_SIDE = 1024;

/** Thrown when a fighter cannot be made. The message is for the player. */
export class PhotoError extends Error {}

/** For the player, when this copy of the game has no forge server. */
export const NO_SERVER = 'This copy of the game is not connected to a forge server, so it cannot make a fighter from a photo.';

async function call(path: string, body?: unknown): Promise<Record<string, unknown>> {
  if (!forgeServer) throw new PhotoError(NO_SERVER);
  let response: Response;
  try {
    response = await fetch(`${forgeServer}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new PhotoError('The forge server does not answer. Check your connection and try again.');
  }
  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    // An answer that is not JSON is handled as an error below.
  }
  if (!response.ok) throw new PhotoError(String(data.error ?? 'The forge server said no.'));
  return data;
}

/** What the forge server can do, or null when there is none or it does not answer. */
export async function forgeInfo(): Promise<ForgeInfo | null> {
  if (!forgeServer) return null;
  try {
    const info = (await call('')) as unknown as ForgeInfo;
    return info.mode === 'off' ? null : info;
  } catch {
    return null;
  }
}

/** Make the photo small enough to send: a JPEG with its longest side at most 1024 pixels. */
export async function shrinkPhoto(file: Blob): Promise<string> {
  const address = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('not a picture'));
      el.src = address;
    });
    const scale = Math.min(1, PHOTO_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.86);
  } catch {
    throw new PhotoError('The game cannot read that file. Use a JPEG or PNG photo.');
  } finally {
    URL.revokeObjectURL(address);
  }
}

/**
 * Start a fighter. Returns the id of the job. `clips` lists the actions to
 * film: leave it out for all of them, or give [] for none (an arena fighter:
 * only the look and the puppet parts).
 */
export async function startFighter(photo: string, name: string, author: string, clips?: ClipKey[]): Promise<string> {
  return String((await call('/fighters', clips ? { name, author, photo, clips } : { name, author, photo })).id);
}

/** Ask the server to film the moves that are missing one more time: all of them, or only `clips`. */
export async function filmAgain(id: string, clips?: ClipKey[]): Promise<void> {
  await call(`/fighters/${encodeURIComponent(id)}/film`, clips ? { clips } : {});
}

/** How the job goes. */
export async function readFighter(id: string): Promise<JobView> {
  return (await call(`/fighters/${encodeURIComponent(id)}`)) as unknown as JobView;
}

/** The strip of frames of one action that is done, as a PNG file. */
export async function fetchStrip(id: string, key: ClipKey): Promise<Blob> {
  if (!forgeServer) throw new PhotoError(NO_SERVER);
  let response: Response;
  try {
    response = await fetch(`${forgeServer}/fighters/${encodeURIComponent(id)}/clips/${key}`);
  } catch {
    throw new PhotoError('The forge server does not answer. Check your connection and try again.');
  }
  if (!response.ok) throw new PhotoError('A move of your fighter did not arrive.');
  return response.blob();
}
