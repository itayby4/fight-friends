// Fighters drawn from video frames. A character folder may hold an "anim"
// folder: strips of frames cut from short AI-made videos (one strip per
// action) and an anim.json that describes them. scripts/anim/build-clips.mjs
// makes both.
//
// The frames are only pictures. Which frame shows is worked out from the
// fight itself: the wind-up frames are spread over a move's real startup
// time, the "peak" frame shows while the move can hit, and the rest are
// spread over its recovery. So a fight never depends on how fast the video
// happened to be, and the look can be switched off without changing anything.

import { getMove, type CharacterDef } from '../sim/character';
import { DODGE_TICKS, GRAB_STARTUP } from '../sim/sim';
import { Action, MoveSlot, Winner, type FighterState } from '../sim/types';
import type { Pose } from './sprites';

type Ctx = CanvasRenderingContext2D;

export interface Clip {
  /** Size of one frame in the strip, and where the fighter's feet are in it. */
  w: number;
  h: number;
  ax: number;
  ay: number;
  /** How many frames. */
  n: number;
  /** A loop (idle, run) and how fast it plays. */
  loop?: boolean;
  fps?: number;
  /** An attack: frames before `a` are the wind-up, `a` to `b` the peak, the rest the recovery. */
  a?: number;
  b?: number;
  /** A jump: the frame at the top. */
  apex?: number;
  /** Lined up by the top (the hands) instead of the feet. */
  hang?: boolean;
}

export interface Sheet {
  /** Strip pixels per game pixel. */
  px: number;
  clips: Record<string, Clip>;
}

const sheets = import.meta.glob<Sheet>('../../characters/**/anim/anim.json', { eager: true, import: 'default' });
const strips = import.meta.glob<string>('../../characters/**/anim/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
});

// A character folder may also hold a shot.png: the picture of its special's
// projectile, facing right (Itay's cat, for example).
const shots = import.meta.glob<string>('../../characters/**/shot.png', {
  eager: true,
  query: '?url',
  import: 'default',
});
const shotByCharacter = new WeakMap<CharacterDef, HTMLImageElement>();

interface Loaded {
  sheet: Sheet;
  /** Folder address, to find the strips. */
  base: string;
  /** The address of each strip, for frames that did not come from a character folder. */
  urls?: Record<string, string>;
  images: Map<string, HTMLImageElement>;
}

// Weak, because the creator makes a new character object after every change.
const byCharacter = new WeakMap<CharacterDef, Loaded | null>();
/** Character folders with video frames, by id such as "builtin/scrapper". */
const byId = new Map<string, { sheet: Sheet; base: string }>();
for (const [path, sheet] of Object.entries(sheets)) {
  const base = path.replace(/anim\.json$/, '');
  const id = base.replace(/^.*\/characters\//, '').replace(/\/anim\/$/, '');
  byId.set(id, { sheet, base });
}

let enabled = true;

/** Switch the video look on or off for everyone. Returns the new setting. */
export function toggleVideoLook(): boolean {
  enabled = !enabled;
  return enabled;
}

export function videoLookOn(): boolean {
  return enabled;
}

/** Tell the game which character folder a character came from. */
export function setClipFolder(c: CharacterDef, id: string): void {
  const shot = Object.entries(shots).find(([path]) => path.endsWith(`/characters/${id}/shot.png`));
  // Tests load the roster outside a browser, where there are no pictures.
  if (shot && typeof Image !== 'undefined') {
    const img = new Image();
    img.src = shot[1];
    shotByCharacter.set(c, img);
  }
  const found = byId.get(id);
  byCharacter.set(c, found ? { ...found, images: new Map() } : null);
}

/**
 * Give a character video frames that are not in a character folder: the
 * ones the game made from a photo and keeps in the browser.
 * @param strips the address of the strip of each clip, by clip name
 */
export function setClipPack(c: CharacterDef, sheet: Sheet, strips: Record<string, string>): void {
  byCharacter.set(c, { sheet, base: '', urls: strips, images: new Map() });
}

/**
 * Draw a character's own shot picture over its projectile, if it has one.
 * The picture is only looks: the hit box is the same small square as always.
 * @param x, y the projectile's middle in pixels
 * @param size the projectile's size in pixels
 * @returns false if the character has no shot picture
 */
export function drawShot(ctx: Ctx, c: CharacterDef, x: number, y: number, size: number, dir: number, tick: number): boolean {
  const img = shotByCharacter.get(c);
  if (!img || !img.complete || img.naturalWidth === 0) return false;
  // Drawn bigger than the box so it reads; a little bob makes it feel alive.
  const w = size * 2.4;
  const h = (w * img.naturalHeight) / img.naturalWidth;
  ctx.save();
  ctx.translate(x, y + Math.sin(tick * 0.6) * 0.8);
  ctx.scale(dir, 1);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, -w * 0.55, -h / 2, w, h);
  ctx.restore();
  return true;
}

/** True if this character has video frames (whether or not the look is on). */
export function hasClips(c: CharacterDef): boolean {
  return !!byCharacter.get(c);
}

function imageOf(loaded: Loaded, name: string): HTMLImageElement | null {
  let img = loaded.images.get(name);
  if (!img) {
    const url = loaded.urls ? loaded.urls[name] : strips[`${loaded.base}${name}.png`];
    if (!url) return null;
    img = new Image();
    img.src = url;
    loaded.images.set(name, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

/** The clip for each attack slot, and what to fall back on when a character has none. */
const SLOT_CLIP: Record<number, string[]> = {
  [MoveSlot.Neutral]: ['neutral', 'side'],
  [MoveSlot.Side]: ['side', 'neutral'],
  [MoveSlot.Up]: ['up', 'side'],
  [MoveSlot.Down]: ['down', 'neutral', 'side'],
  [MoveSlot.Dash]: ['dash', 'side'],
  [MoveSlot.Air]: ['air', 'side'],
  [MoveSlot.AirUp]: ['airUp', 'up', 'air'],
  [MoveSlot.AirDown]: ['airDown', 'air'],
  [MoveSlot.Special]: ['special', 'side'],
  [MoveSlot.Super]: ['super', 'special', 'side'],
  [MoveSlot.Bat]: ['side'],
  [MoveSlot.Toss]: ['special', 'side'],
};

function pickClip(sheet: Sheet, names: string[]): [string, Clip] | null {
  for (const name of names) {
    const clip = sheet.clips[name];
    if (clip) return [name, clip];
  }
  return null;
}

/** Which frame of a three-part clip shows: before the peak, at it, or after. */
function phased(clip: Clip, before: number, at: number, after: number): number {
  const a = clip.a ?? 0;
  const b = clip.b ?? a + 1;
  // before, at and after are each 0 to 1, or -1 when that part is not playing.
  if (before >= 0) return Math.min(a - 1, Math.floor(before * a));
  if (at >= 0) return Math.min(b - 1, a + Math.floor(at * (b - a)));
  return Math.min(clip.n - 1, b + Math.floor(after * (clip.n - b)));
}

/** Per fighter on screen: was it in the air, and when did it land. */
const memory = new Map<number, { wasAir: boolean; landedAt: number }>();

export function resetClips(): void {
  memory.clear();
}

/**
 * Draw a fighter from its video frames.
 * @param key a number that stays the same for this fighter on screen
 * @param pose the puppet's pose for the same moment; only its squash, roll and shake are used
 * @returns false if this character has no video frames (or the look is off)
 */
export function drawClipFighter(
  ctx: Ctx,
  key: number,
  c: CharacterDef,
  f: FighterState | null,
  pose: Pose,
  feetX: number,
  feetY: number,
  facing: number,
  flash: boolean,
  clock: number,
  winner: number = Winner.None,
): boolean {
  if (!enabled) return false;
  const loaded = byCharacter.get(c);
  if (!loaded) return false;
  const sheet = loaded.sheet;

  let mem = memory.get(key);
  if (!mem) {
    mem = { wasAir: false, landedAt: -99 };
    memory.set(key, mem);
  }
  if (f && !f.grounded) mem.wasAir = true;
  else if (f && mem.wasAir) {
    mem.wasAir = false;
    mem.landedAt = clock;
  }

  let chosen: [string, Clip] | null = null;
  let frame = 0;
  const idle = (): void => {
    chosen = pickClip(sheet, ['idle']);
    const clip = chosen?.[1];
    if (clip) frame = Math.floor((clock * (clip.fps ?? 8)) / 60) % clip.n;
  };

  if (!f || (winner !== Winner.None && f.action !== Action.Hitstun)) {
    idle();
  } else if (f.action === Action.Attack) {
    const m = getMove(c, f.move);
    // A borrowed attack uses the picture of the move it borrows.
    const root = c.rootSlot[f.move] ?? f.move;
    chosen = pickClip(sheet, [...(SLOT_CLIP[f.move] ?? []), ...(SLOT_CLIP[root] ?? []), 'side']);
    if (chosen && m) {
      const t = f.moveFrame;
      if (t < m.startup) frame = phased(chosen[1], t / m.startup, -1, -1);
      else if (t < m.startup + m.active) frame = phased(chosen[1], -1, (t - m.startup) / m.active, -1);
      else frame = phased(chosen[1], -1, -1, (t - m.startup - m.active) / Math.max(1, m.recovery));
    }
  } else if (f.action === Action.Hitstun) {
    chosen = pickClip(sheet, ['hurt']);
    if (chosen) {
      // Snap to the hit pose, hold it while flying, and ease out at the end.
      const clip = chosen[1];
      const b = clip.b ?? 1;
      const left = f.timer;
      const tail = clip.n - b;
      frame = left < tail * 3 ? Math.min(clip.n - 1, b + Math.floor(tail - left / 3)) : (clip.a ?? 0);
    }
  } else if (f.action === Action.Shield || f.action === Action.Dodge) {
    chosen = pickClip(sheet, ['shield']);
    if (chosen) {
      const a = chosen[1].a ?? chosen[1].n - 1;
      frame = f.action === Action.Shield ? Math.min(a, f.moveFrame) : a;
    }
  } else if (f.action === Action.Grab) {
    chosen = pickClip(sheet, ['grab', 'side']);
    if (chosen) {
      const t = f.moveFrame;
      if (t < GRAB_STARTUP) frame = phased(chosen[1], t / GRAB_STARTUP, -1, -1);
      else if (t < GRAB_STARTUP + 2) frame = phased(chosen[1], -1, 0, -1);
      else frame = phased(chosen[1], -1, -1, Math.min(1, (t - GRAB_STARTUP - 2) / 16));
    }
  } else if (f.action === Action.Ledge) {
    chosen = pickClip(sheet, ['ledge']);
    if (chosen) frame = chosen[1].a ?? chosen[1].n - 1;
  } else if (!f.grounded) {
    chosen = pickClip(sheet, ['jump']);
    if (chosen) {
      // Rising frames on the way up, falling frames on the way down.
      const clip = chosen[1];
      const apex = clip.apex ?? Math.floor(clip.n / 2);
      const rise = Math.max(-1, Math.min(1, -f.vy / c.jumpVel));
      if (rise > 0) frame = Math.round(apex * (1 - rise));
      else frame = Math.min(clip.n - 2, apex + Math.round((clip.n - 2 - apex) * Math.min(1, -rise * 1.5)));
    }
  } else if (Math.abs(f.vx) > 64) {
    chosen = pickClip(sheet, ['run']);
    if (chosen) {
      // The run follows the distance covered, so the feet do not slide much.
      const clip = chosen[1];
      const stride = (c.bodyH / 256) * 1.5;
      const along = (f.x / 256) * f.facing;
      frame = Math.floor((((along / stride) % 1) + 1) % 1 * clip.n);
    }
  } else {
    // Just landed: show the last frame of the jump (the landing) for a moment.
    const jump = sheet.clips.jump;
    if (jump && clock - mem.landedAt >= 0 && clock - mem.landedAt < 5) {
      chosen = ['jump', jump];
      frame = jump.n - 1;
    } else {
      idle();
    }
  }
  if (!chosen) idle();
  if (!chosen) return false;
  const [name, clip] = chosen as [string, Clip];
  const img = imageOf(loaded, name);
  if (!img) return false;
  frame = Math.max(0, Math.min(clip.n - 1, frame));

  const s = 1 / sheet.px;
  ctx.save();
  ctx.translate(feetX + pose.shake, feetY);
  ctx.scale(facing, 1);
  if (pose.squash !== 1) ctx.scale(1 / Math.sqrt(pose.squash), pose.squash);
  // A roll, or tumbling through the air after a big hit.
  const rolling = f && (f.action === Action.Dodge || (f.action === Action.Hitstun && pose.spin !== 0));
  if (rolling) {
    const middle = -(c.bodyH / 256) * 0.5;
    const spin = f.action === Action.Dodge ? ((f.vx * f.facing >= 0 ? 1 : -1) * Math.min(1, f.moveFrame / (DODGE_TICKS - 6)) * Math.PI * 2) : pose.spin;
    ctx.translate(0, middle);
    ctx.rotate(spin);
    ctx.translate(0, -middle);
  }
  if ('filter' in ctx && flash) ctx.filter = 'brightness(2.2) contrast(0.6)';
  ctx.imageSmoothingEnabled = false;
  // A hanging frame is lined up by the hands, which hold the ledge three quarters up the body.
  const top = clip.hang ? -(c.bodyH / 256) * 0.75 - 4 : -clip.ay * s;
  ctx.drawImage(img, frame * clip.w, 0, clip.w, clip.h, -clip.ax * s, top, clip.w * s, clip.h * s);
  ctx.restore();
  return true;
}
