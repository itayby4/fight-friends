// A page for looking at fighter animation up close, while developing.
// Open the game with "?animlab" in the address, or call __ff.lab() in the
// console. Each row is one thing a fighter does, shown frame by frame.

import { getMove, moveLength, type CharacterDef } from '../sim/character';
import { createState } from '../sim/sim';
import { Action, MoveSlot, type FighterState } from '../sim/types';
import { animate, resetAnimation } from './animator';
import { drawFighterArt } from './puppet';
import { junkyard } from './stages/junkyard';

/** One row: a name, and the fighter's state on each tick of it. */
interface Row {
  name: string;
  frames: FighterState[];
}

function base(c: CharacterDef): FighterState {
  const f = createState({ stage: junkyard, chars: [c, c] }).fighters[0];
  f.x = 0;
  f.y = 0;
  f.facing = 1;
  return f;
}

function rows(c: CharacterDef): Row[] {
  const out: Row[] = [];
  const idle: FighterState[] = [];
  for (let t = 0; t < 40; t++) idle.push(base(c));
  out.push({ name: 'idle', frames: idle });

  const run: FighterState[] = [];
  let x = 0;
  for (let t = 0; t < 40; t++) {
    const f = base(c);
    f.vx = Math.min(c.runSpeed, (c.runSpeed * (t + 1)) / 6);
    x += f.vx;
    f.x = x;
    run.push(f);
  }
  out.push({ name: 'run', frames: run });

  const jump: FighterState[] = [];
  let vy = -c.jumpVel;
  let y = 0;
  for (let t = 0; t < 60 && (t === 0 || y < 0); t++) {
    const f = base(c);
    f.grounded = false;
    vy += c.gravity;
    y += vy;
    f.vy = vy;
    f.y = Math.min(0, y);
    jump.push(f);
  }
  for (let t = 0; t < 10; t++) jump.push(base(c));
  out.push({ name: 'jump', frames: jump });

  const slots: [string, number][] = [
    ['neutral', MoveSlot.Neutral],
    ['side', MoveSlot.Side],
    ['up', MoveSlot.Up],
    ['air', MoveSlot.Air],
    ['special', MoveSlot.Special],
  ];
  for (const [name, slot] of slots) {
    const m = getMove(c, slot)!;
    const frames: FighterState[] = [];
    for (let t = 0; t < 4; t++) frames.push(base(c));
    for (let t = 0; t < moveLength(m); t++) {
      const f = base(c);
      f.action = Action.Attack;
      f.move = slot;
      f.moveFrame = t;
      if (slot === MoveSlot.Air) f.grounded = false;
      frames.push(f);
    }
    for (let t = 0; t < 6; t++) frames.push(base(c));
    out.push({ name, frames });
  }

  const hurt: FighterState[] = [];
  for (let t = 0; t < 30; t++) {
    const f = base(c);
    f.action = Action.Hitstun;
    f.grounded = false;
    f.vx = -2400 + t * 40;
    f.vy = -2000 + t * 120;
    hurt.push(f);
  }
  out.push({ name: 'hurt', frames: hurt });

  const roll: FighterState[] = [];
  for (let t = 0; t < 22; t++) {
    const f = base(c);
    f.action = Action.Dodge;
    f.moveFrame = t;
    f.vx = 768;
    roll.push(f);
  }
  out.push({ name: 'roll', frames: roll });
  return out;
}

/**
 * Draw the lab into a canvas that covers the page.
 * @param only show just these rows, by name
 * @param columns how many frames to show per row
 */
export function showLab(c: CharacterDef, only: string[] = [], columns = 10): void {
  let canvas = document.getElementById('animlab') as HTMLCanvasElement | null;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'animlab';
    canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:9999;background:#2b1b3d';
    document.body.appendChild(canvas);
  }
  const list = rows(c).filter((r) => only.length === 0 || only.includes(r.name));
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = w * 2;
  canvas.height = h * 2;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(2, 2);
  ctx.fillStyle = '#2b1b3d';
  ctx.fillRect(0, 0, w, h);
  const cellW = (w - 50) / columns;
  const cellH = h / list.length;
  const zoom = Math.min(cellW / 40, cellH / 62);

  list.forEach((row, r) => {
    resetAnimation();
    ctx.fillStyle = '#ffffff';
    ctx.font = '10px monospace';
    ctx.fillText(row.name, 2, r * cellH + 12);
    // Every tick goes through the animator, so easing shows; only some are drawn.
    const every = Math.max(1, Math.ceil(row.frames.length / columns));
    row.frames.forEach((f, t) => {
      const view = { tick: t, hitstop: 0, winner: -1 };
      const pose = animate(1000 + r, f, c, view, t);
      if (t % every !== 0) return;
      const col = t / every;
      if (col >= columns) return;
      const cx = 50 + col * cellW + cellW / 2;
      const floor = r * cellH + cellH - 6;
      ctx.fillStyle = '#6b4a3a';
      ctx.fillRect(50 + col * cellW + 1, floor, cellW - 2, 2);
      ctx.save();
      ctx.beginPath();
      ctx.rect(50 + col * cellW, r * cellH, cellW, cellH);
      ctx.clip();
      ctx.translate(cx, floor);
      ctx.scale(zoom, zoom);
      drawFighterArt(ctx, c, pose, 0, f.y / 256, 1, false);
      ctx.restore();
      ctx.fillStyle = '#b9a7d6';
      ctx.font = '8px monospace';
      ctx.fillText(String(t), 50 + col * cellW + 2, r * cellH + 10);
    });
  });
}

export function hideLab(): void {
  document.getElementById('animlab')?.remove();
}
