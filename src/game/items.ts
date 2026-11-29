// Drawing items: food, bats and bombs, on the stage and in a fighter's
// hands. Pixel art made of rectangles, in the same junky style as the kit.

import type { CharacterDef } from '../sim/character';
import { BOMB_FUSE, ItemKind } from '../sim/sim';
import { MoveSlot, type FighterState, type Item, type SimState } from '../sim/types';
import { BAT_MOVE } from '../sim/character';
import { skeletonOf, type Pose } from './sprites';

type Ctx = CanvasRenderingContext2D;

const OUTLINE = '#1a1423';

function burger(ctx: Ctx, x: number, y: number): void {
  // x, y: the middle of the bottom edge.
  const r = (dx: number, dy: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(x + dx), Math.round(y + dy), w, h);
  };
  r(-6, -11, 12, 11, OUTLINE);
  r(-5, -10, 10, 3, '#e8a33d');
  r(-4, -11, 8, 1, '#e8a33d');
  r(-3, -10, 1, 1, '#fff3c4');
  r(1, -9, 1, 1, '#fff3c4');
  r(-5, -7, 10, 1, '#51cf66');
  r(-5, -6, 10, 2, '#7a3e1d');
  r(-5, -4, 10, 1, '#ffd43b');
  r(-5, -3, 10, 2, '#d68a2e');
}

function bomb(ctx: Ctx, x: number, y: number, fuse: number, tick: number): void {
  const r = (dx: number, dy: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(x + dx), Math.round(y + dy), w, h);
  };
  // A round black bomb, flashing red as the fuse runs out.
  const danger = fuse < 60 && tick & 4;
  const body = danger ? '#c92a2a' : '#2b2b36';
  r(-5, -11, 10, 10, OUTLINE);
  r(-6, -9, 12, 6, OUTLINE);
  r(-4, -10, 8, 8, body);
  r(-5, -8, 10, 4, body);
  r(-3, -9, 2, 2, '#868e96');
  // The fuse, with a spark that flickers.
  r(1, -13, 1, 2, '#c8a46b');
  r(2, -14, 1, 1, '#c8a46b');
  const spark = tick & 2 ? '#ffd43b' : '#ff922b';
  r(2, -16, 2, 2, spark);
  if (fuse < BOMB_FUSE / 2 && tick & 1) r(4, -17, 1, 1, '#ffffff');
}

/** A nail bat, drawn from its handle along an angle (radians, 0 points forward). */
function bat(ctx: Ctx, x: number, y: number, angle: number, facing: number): void {
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.scale(facing, 1);
  ctx.rotate(angle);
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(-1, -2, 20, 4);
  ctx.fillRect(9, -3, 11, 6);
  ctx.fillStyle = '#8b5a2b';
  ctx.fillRect(0, -1, 10, 2);
  ctx.fillStyle = '#b07a3e';
  ctx.fillRect(10, -2, 9, 4);
  ctx.fillStyle = '#d9a066';
  ctx.fillRect(10, -2, 9, 1);
  // Nails sticking out.
  ctx.fillStyle = '#ced4da';
  ctx.fillRect(13, -4, 1, 2);
  ctx.fillRect(16, 2, 1, 2);
  ctx.fillRect(18, -4, 1, 2);
  // Tape on the handle.
  ctx.fillStyle = '#868e96';
  ctx.fillRect(2, -1, 2, 2);
  ctx.restore();
}

function batLying(ctx: Ctx, x: number, y: number): void {
  bat(ctx, x - 10, y - 3, 0, 1);
}

/** Items on the stage and in the air. */
export function drawItems(ctx: Ctx, s: SimState): void {
  for (const it of s.items) drawItem(ctx, it, s.tick);
}

function drawItem(ctx: Ctx, it: Item, tick: number): void {
  const x = it.x / 256;
  // Items lying around bob a little, so they catch the eye.
  const y = it.y / 256 - (it.grounded ? ((tick >> 4) & 1) : 0);
  if (it.kind === ItemKind.Food) burger(ctx, x, y);
  else if (it.kind === ItemKind.Bat) batLying(ctx, x, y);
  else bomb(ctx, x, y, it.fuse, tick);
}

/** What a fighter is holding: a bat in the front hand, or a lit bomb. */
export function drawHeld(
  ctx: Ctx,
  f: FighterState,
  c: CharacterDef,
  pose: Pose,
  feetX: number,
  feetY: number,
  tick: number,
): void {
  if (f.bat <= 0 && f.bomb <= 0 && f.move !== MoveSlot.Bat) return;
  const hand = skeletonOf(c, pose).frontArm.hand;
  const hx = feetX + hand[0] * f.facing;
  const hy = feetY - hand[1];
  if (f.bomb > 0) {
    bomb(ctx, hx, hy + 6, f.bomb, tick);
    return;
  }
  // Over the shoulder, or swinging: back, then around, then through.
  let angle = -1.9;
  if (f.move === MoveSlot.Bat) {
    const m = BAT_MOVE;
    const t = f.moveFrame;
    if (t < m.startup) angle = -1.9 - 0.8 * (t / m.startup);
    else if (t < m.startup + m.active) angle = -2.7 + 3.0 * ((t - m.startup + 1) / m.active);
    else angle = 0.3 + 0.4 * Math.min(1, (t - m.startup - m.active) / 6);
  }
  bat(ctx, hx, hy, angle, f.facing);
  // Swings left, as little dots over the fighter.
  for (let i = 0; i < f.bat; i++) {
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(Math.round(feetX - 5 + i * 4), Math.round(feetY - c.bodyH / 256 - 10), 3, 3);
    ctx.fillStyle = '#d9a066';
    ctx.fillRect(Math.round(feetX - 4 + i * 4), Math.round(feetY - c.bodyH / 256 - 9), 1, 1);
  }
}
