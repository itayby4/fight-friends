// Fighters made from a picture. A character folder may hold a "parts.png":
// one image with six body parts on a see-through or plain magenta background,
// in two rows:
//
//     head        torso       upper arm
//     forearm     thigh       shin with boot
//
// Each part is drawn once, facing right, with limbs pointing straight down.
// The game cuts the parts out and hangs them on the same skeleton the
// built-in kit uses, like a paper puppet. So a picture drawn by a person or
// by an image generator moves, attacks and matches its hitboxes without any
// animation frames.
//
// A character with no parts.png is drawn from the built-in kit instead.

import type { CharacterDef } from '../sim/character';
import { drawSprite, skeletonOf, type Point, type Pose } from './sprites';

type Ctx = CanvasRenderingContext2D;

interface Part {
  image: HTMLCanvasElement;
  w: number;
  h: number;
  /** The middle of the part at its top edge and at its bottom edge, in image pixels. */
  topX: number;
  bottomX: number;
}

interface Puppet {
  head: Part;
  torso: Part;
  upperArm: Part;
  forearm: Part;
  thigh: Part;
  shin: Part;
}

const PART_NAMES = ['head', 'torso', 'upperArm', 'forearm', 'thigh', 'shin'] as const;

/**
 * Which sheet each character uses, set when the roster is built. The
 * creator makes a new character object after every change, so the list must
 * not keep old ones alive.
 */
const sheets = new WeakMap<CharacterDef, string>();
/** Loaded puppets by sheet address. null means still loading, or not usable. */
const puppets = new Map<string, Puppet | null>();

export function setPartsSheet(c: CharacterDef, url: string): void {
  sheets.set(c, url);
}

/** True for the background around the parts: see-through, or plain magenta. */
function isBackground(px: Uint8ClampedArray, i: number): boolean {
  const r = px[i * 4];
  const g = px[i * 4 + 1];
  const b = px[i * 4 + 2];
  if (px[i * 4 + 3] < 128) return true;
  return r > 150 && b > 150 && g < 110 && Math.abs(r - b) < 90;
}

/** The average x of the solid pixels in a band of rows of a part. */
function bandCenter(alpha: Uint8ClampedArray, w: number, fromRow: number, toRow: number): number {
  let sum = 0;
  let count = 0;
  for (let y = fromRow; y < toRow; y++) {
    for (let x = 0; x < w; x++) {
      if (alpha[(y * w + x) * 4 + 3] > 0) {
        sum += x;
        count++;
      }
    }
  }
  return count ? sum / count : w / 2;
}

/** Find the six parts in a sheet and cut each one out. */
function cutParts(img: HTMLImageElement): Puppet | null {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const sheet = document.createElement('canvas');
  sheet.width = w;
  sheet.height = h;
  const sctx = sheet.getContext('2d')!;
  sctx.drawImage(img, 0, 0);
  const data = sctx.getImageData(0, 0, w, h);
  const px = data.data;

  // Label every blob of solid pixels with its own number.
  const label = new Int32Array(w * h);
  const blobs: { minX: number; minY: number; maxX: number; maxY: number; size: number; id: number }[] = [];
  const stack: number[] = [];
  for (let start = 0; start < w * h; start++) {
    if (label[start] !== 0 || isBackground(px, start)) continue;
    const id = blobs.length + 1;
    const blob = { minX: w, minY: h, maxX: 0, maxY: 0, size: 0, id };
    label[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      blob.size++;
      if (x < blob.minX) blob.minX = x;
      if (x > blob.maxX) blob.maxX = x;
      if (y < blob.minY) blob.minY = y;
      if (y > blob.maxY) blob.maxY = y;
      const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const n of next) {
        if (n < 0 || label[n] !== 0) continue;
        if (isBackground(px, n)) continue;
        label[n] = id;
        stack.push(n);
      }
    }
    blobs.push(blob);
  }

  // The six biggest blobs are the parts. Put them in reading order.
  const big = blobs.sort((a, b) => b.size - a.size).slice(0, 6);
  if (big.length < 6 || big[5].size < w * h * 0.002) return null;
  big.sort((a, b) => a.minY + a.maxY - (b.minY + b.maxY));
  const rows = [big.slice(0, 3), big.slice(3, 6)];
  for (const row of rows) row.sort((a, b) => a.minX + a.maxX - (b.minX + b.maxX));
  const ordered = [...rows[0], ...rows[1]];

  const puppet = {} as Record<(typeof PART_NAMES)[number], Part>;
  ordered.forEach((blob, index) => {
    const pw = blob.maxX - blob.minX + 1;
    const ph = blob.maxY - blob.minY + 1;
    const part = document.createElement('canvas');
    part.width = pw;
    part.height = ph;
    const pctx = part.getContext('2d')!;
    const out = pctx.createImageData(pw, ph);
    for (let y = 0; y < ph; y++) {
      for (let x = 0; x < pw; x++) {
        const from = (blob.minY + y) * w + blob.minX + x;
        if (label[from] !== blob.id) continue;
        const to = (y * pw + x) * 4;
        out.data[to] = px[from * 4];
        out.data[to + 1] = px[from * 4 + 1];
        out.data[to + 2] = px[from * 4 + 2];
        out.data[to + 3] = 255;
      }
    }
    pctx.putImageData(out, 0, 0);
    const band = Math.max(1, Math.round(ph * 0.12));
    puppet[PART_NAMES[index]] = {
      image: part,
      w: pw,
      h: ph,
      topX: bandCenter(out.data, pw, 0, band),
      bottomX: bandCenter(out.data, pw, ph - band, ph),
    };
  });
  return puppet;
}

/**
 * True when a picture can be used as a parts sheet: the game finds six
 * separate parts in it. `url` can be a data address.
 */
export function checkPartsSheet(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const cut = cutParts(img);
        // Keep it, so the fighter shows at once when it is drawn.
        if (cut) puppets.set(url, cut);
        resolve(cut !== null);
      } catch {
        resolve(false);
      }
    };
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

/** The puppet for a character, or null if it has none (or it is still loading). */
function puppetOf(c: CharacterDef): Puppet | null {
  const url = sheets.get(c);
  if (!url) return null;
  if (!puppets.has(url)) {
    puppets.set(url, null);
    const img = new Image();
    img.onload = () => {
      try {
        const cut = cutParts(img);
        if (!cut) console.warn(`The parts sheet for "${c.name}" needs six separate parts on magenta.`);
        puppets.set(url, cut);
      } catch (e) {
        console.warn(`Could not read the parts sheet for "${c.name}".`, e);
      }
    };
    img.src = url;
  }
  return puppets.get(url) ?? null;
}

/**
 * Draw one part stretched between two joints.
 * @param from the joint at the part's top
 * @param to the joint at the part's bottom
 * @param rest the natural distance between those joints, which sets the width
 * @param topAt how far down the picture the top joint sits (0 to 1)
 * @param bottomAt how far down the picture the bottom joint sits (0 to 1)
 */
function drawPart(
  ctx: Ctx,
  part: Part,
  from: Point,
  to: Point,
  rest: number,
  topAt: number,
  bottomAt: number,
  wide = 1,
): void {
  const ax = from[0];
  const ay = -from[1];
  const dx = to[0] - ax;
  const dy = -to[1] - ay;
  const length = Math.hypot(dx, dy) || 0.001;
  const span = part.h * (bottomAt - topAt);
  ctx.save();
  ctx.translate(ax, ay);
  ctx.rotate(Math.atan2(dy, dx) - Math.PI / 2);
  // Width follows the natural size. Length follows the pose, so limbs can stretch.
  ctx.scale((rest / span) * wide, length / span);
  ctx.drawImage(part.image, -part.topX, -part.h * topAt);
  ctx.restore();
}

/** Draw a picture-based fighter. Returns false if this character has none ready. */
function drawPuppet(
  ctx: Ctx,
  c: CharacterDef,
  pose: Pose,
  feetX: number,
  feetY: number,
  facing: number,
  flash: boolean,
): boolean {
  const puppet = puppetOf(c);
  if (!puppet) return false;
  const s = skeletonOf(c, pose);
  const canFilter = 'filter' in ctx;
  const normal = flash ? 'brightness(2.4) contrast(0.5)' : 'none';
  const shaded = flash ? normal : 'brightness(0.68)';

  ctx.save();
  // From here on: x is forward and y is down, with the feet at (0, 0).
  bodyTransform(ctx, c, pose, feetX, feetY, facing);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const upper = s.armLen / 2;
  const thigh = s.legLen / 2;

  // The far arm and leg first, a little darker, so the body covers them.
  if (canFilter) ctx.filter = shaded;
  drawPart(ctx, puppet.upperArm, s.backArm.shoulder, s.backArm.elbow, upper, 0.1, 0.92);
  drawPart(ctx, puppet.forearm, s.backArm.elbow, s.backArm.hand, upper, 0.06, 0.82);
  drawPart(ctx, puppet.thigh, s.backLeg.hip, s.backLeg.knee, thigh, 0.06, 0.9);
  drawPart(ctx, puppet.shin, s.backLeg.knee, s.backLeg.foot, thigh, 0.08, 1);
  if (canFilter) ctx.filter = normal;

  drawPart(ctx, puppet.thigh, s.frontLeg.hip, s.frontLeg.knee, thigh, 0.06, 0.9);
  drawPart(ctx, puppet.shin, s.frontLeg.knee, s.frontLeg.foot, thigh, 0.08, 1);

  // The torso hangs from the base of the neck down to the hips.
  // A twisted torso looks a little narrower from the side.
  const chest: Point = [s.chest[0], s.chest[1] + 1];
  const hips: Point = [s.hips[0], s.hips[1] - 2];
  drawPart(ctx, puppet.torso, chest, hips, s.torsoH + 3, 0.04, 0.97, 1 - Math.abs(pose.turn) * 0.12);

  // The head sits on the neck, tilted with the lean. It is scaled like the
  // torso (and a touch bigger), so the artist's own proportions are kept:
  // a huge afro or a tall hat stays huge.
  const head = puppet.head;
  const scale = ((s.torsoH + 3) / (puppet.torso.h * 0.93)) * 1.12;
  ctx.save();
  ctx.translate(s.neck[0], -s.neck[1] + 1);
  ctx.rotate(pose.tilt * 0.8 + pose.headTilt + pose.lean * 0.02);
  ctx.scale(scale, scale);
  ctx.drawImage(head.image, -head.bottomX, -head.h * 0.94);
  ctx.restore();

  // The near arm last, so a punch is drawn over everything.
  drawPart(ctx, puppet.upperArm, s.frontArm.shoulder, s.frontArm.elbow, upper, 0.1, 0.92);
  const fist = pose.front.size > 3 ? 1.25 : 1;
  drawPart(ctx, puppet.forearm, s.frontArm.elbow, s.frontArm.hand, upper, 0.06, 0.82, fist);

  ctx.restore();
  return true;
}

/**
 * Move the drawing to the fighter's feet and apply the whole-body parts of a
 * pose: the shake of a hit, squash and stretch, and a roll or tumble.
 * Afterwards x is forward, y is down, and the feet are at (0, 0).
 */
function bodyTransform(
  ctx: Ctx,
  c: CharacterDef,
  pose: Pose,
  feetX: number,
  feetY: number,
  facing: number,
): void {
  ctx.translate(feetX + pose.shake, feetY);
  ctx.scale(facing, 1);
  if (pose.squash !== 1) {
    // Squash keeps the body's volume: shorter means wider.
    ctx.scale(1 / Math.sqrt(pose.squash), pose.squash);
  }
  if (pose.spin !== 0) {
    const middle = -(c.bodyH / 256) * 0.5;
    ctx.translate(0, middle);
    ctx.rotate(pose.spin);
    ctx.translate(0, -middle);
  }
}

/**
 * Draw a fighter: from its picture if it has one, otherwise from the kit.
 * The feet may be between pixels; the kit is snapped to whole pixels.
 */
export function drawFighterArt(
  ctx: Ctx,
  c: CharacterDef,
  pose: Pose,
  feetX: number,
  feetY: number,
  facing: number,
  flash: boolean,
): void {
  if (drawPuppet(ctx, c, pose, feetX, feetY, facing, flash)) return;
  const x = Math.round(feetX);
  const y = Math.round(feetY);
  if (pose.squash === 1 && pose.spin === 0 && pose.shake === 0) {
    drawSprite(ctx, c, pose, x, y, facing, flash);
    return;
  }
  // The kit draws in screen pixels and mirrors by itself, so only the
  // squash and the roll are applied here.
  ctx.save();
  ctx.translate(x + Math.round(pose.shake), y);
  if (pose.squash !== 1) ctx.scale(1 / Math.sqrt(pose.squash), pose.squash);
  if (pose.spin !== 0) {
    const middle = -(c.bodyH / 256) * 0.5;
    ctx.translate(0, middle);
    ctx.rotate(pose.spin * facing);
    ctx.translate(0, -middle);
  }
  drawSprite(ctx, c, pose, 0, 0, facing, flash);
  ctx.restore();
}
