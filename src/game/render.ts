// Draws the fight on a 640x360 canvas. Drawing only reads the state; it
// never changes it.

import type { CharacterDef, StatName } from '../sim/character';
import { FP, toPx } from '../sim/fixed';
import {
  activeGrabBox,
  activeHitbox,
  hurtbox,
  isDodgeSafe,
  MATCH_TICKS,
  projectileBox,
  METER_MAX,
  placings,
  SHIELD_MAX,
  type MatchConfig,
} from '../sim/sim';
import { Action, Winner, type FighterState, type Rect, type SimState } from '../sim/types';
import { animate, drawSmear } from './animator';
import { drawClipFighter, drawShot, hasClips, videoLookOn } from './clips';
import { visibleCombos } from './combocounter';
import { drawEffects, shakeOffset } from './effects';
import { drawHeld, drawItems } from './items';
import { drawFighterArt } from './puppet';
import { idlePose } from './sprites';
import type { StageInfo } from './stages';
import { isTouch } from './touch';

export const SCREEN_W = 640;
export const SCREEN_H = 360;

type Ctx = CanvasRenderingContext2D;

const OUTLINE = '#1a1423';
const FONT = '"Courier New", monospace';

function fillBox(ctx: Ctx, r: Rect, color: string): void {
  const x = toPx(r.left);
  const y = toPx(r.top);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, toPx(r.right) - x, toPx(r.bottom) - y);
}

function strokeBox(ctx: Ctx, r: Rect, color: string): void {
  const x = toPx(r.left);
  const y = toPx(r.top);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, toPx(r.right) - x - 1, toPx(r.bottom) - y - 1);
}

function label(ctx: Ctx, text: string, x: number, y: number, size: number, color: string): void {
  ctx.font = `bold ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = OUTLINE;
  ctx.fillText(text, x + 1, y + 1);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

// Shapes in the background: [x, width, height].
const HEAPS: number[][] = [
  [0, 70, 60],
  [50, 90, 95],
  [130, 60, 50],
  [300, 110, 70],
  [400, 60, 110],
  [450, 120, 55],
  [560, 80, 90],
];

// Background pictures, one per stage, found by file name. A stage without
// one is drawn from its colours alone.
const ART = import.meta.glob<string>('./stages/art/*.png', { eager: true, query: '?url', import: 'default' });

/** Loaded background pictures by address. */
const pictures = new Map<string, HTMLImageElement>();

function pictureOf(url: string): HTMLImageElement | null {
  let img = pictures.get(url);
  if (!img) {
    img = new Image();
    img.src = url;
    pictures.set(url, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

function drawBackground(ctx: Ctx, stage: StageInfo): void {
  ctx.fillStyle = stage.sky;
  ctx.fillRect(-16, -16, SCREEN_W + 32, SCREEN_H + 32);
  const url = ART[`./stages/art/${stage.art}.png`];
  const art = url ? pictureOf(url) : null;
  if (art) {
    // A little bigger than the screen, so screen shake never shows an edge.
    ctx.drawImage(art, -8, -5, SCREEN_W + 16, SCREEN_H + 10);
    // Darken it a touch, so the fighters stand out in front.
    ctx.fillStyle = 'rgba(10,6,20,0.22)';
    ctx.fillRect(-16, -16, SCREEN_W + 32, SCREEN_H + 32);
    return;
  }
  // A square moon.
  ctx.fillStyle = '#ffe8a3';
  ctx.fillRect(500, 40, 34, 34);
  ctx.fillStyle = '#f5d27a';
  ctx.fillRect(506, 48, 8, 8);
  ctx.fillRect(520, 60, 6, 6);
  for (const [x, w, h] of HEAPS) {
    ctx.fillStyle = stage.far;
    ctx.fillRect(x, SCREEN_H - h, w, h + 16);
    ctx.fillStyle = stage.farDetail;
    ctx.fillRect(x + 6, SCREEN_H - h + 6, 10, 6);
    ctx.fillRect(x + w - 22, SCREEN_H - h + 18, 12, 8);
    ctx.fillRect(x + 12, SCREEN_H - h + 30, 6, 6);
  }
}

/** A repeatable number from a position, for scattering small details. */
function speck(x: number, y: number): number {
  let h = Math.imul(x * 374761393 + y * 668265263, 1274126177);
  h ^= h >>> 13;
  return (h >>> 0) % 1000;
}

function drawStage(ctx: Ctx, stage: StageInfo): void {
  for (const s of stage.def.solids) {
    const x = toPx(s.left);
    const y = toPx(s.top);
    const w = toPx(s.right) - x;
    const h = Math.min(toPx(s.bottom), SCREEN_H + 8) - y;
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = stage.ground;
    ctx.fillRect(x, y, w, h);
    // Darker bands lower down, so the block has weight.
    ctx.fillStyle = "rgba(10,6,20,0.18)";
    for (let band = 1; band <= 3; band++) ctx.fillRect(x, y + 8 + band * 12, w, h);
    // Welded panels with seams, bolts and rust spots.
    for (let px = x; px < x + w; px += 40) {
      ctx.fillStyle = stage.groundDetail;
      ctx.fillRect(px, y + 6, 1, h);
      ctx.fillStyle = stage.rivet;
      for (let by = y + 14; by < y + h - 4; by += 22) {
        ctx.fillRect(px + 3, by, 2, 2);
        ctx.fillRect(px + 35, by, 2, 2);
      }
    }
    for (let py = y + 12; py < y + h - 6; py += 9) {
      for (let px = x + 4; px < x + w - 8; px += 11) {
        const r = speck(px, py);
        if (r < 70) {
          ctx.fillStyle = stage.groundDetail;
          ctx.fillRect(px, py, 3 + (r % 5), 2 + (r % 3));
        } else if (r < 85) {
          ctx.fillStyle = stage.plate;
          ctx.fillRect(px, py, 2, 1);
        }
      }
    }
    // A patch of mismatched sheet metal here and there.
    for (let px = x + 18; px < x + w - 30; px += 96) {
      const r = speck(px, y);
      const py = y + 16 + (r % 18);
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(px - 1, py - 1, 24, 14);
      ctx.fillStyle = r % 2 ? stage.plate : stage.groundDetail;
      ctx.fillRect(px, py, 22, 12);
      ctx.fillStyle = stage.plateLight;
      ctx.fillRect(px, py, 22, 1);
      ctx.fillStyle = stage.rivet;
      ctx.fillRect(px + 1, py + 2, 1, 1);
      ctx.fillRect(px + 20, py + 2, 1, 1);
      ctx.fillRect(px + 1, py + 10, 1, 1);
      ctx.fillRect(px + 20, py + 10, 1, 1);
    }
    // Top plate with rivets, and hazard stripes along its lower edge.
    ctx.fillStyle = stage.plate;
    ctx.fillRect(x, y, w, 6);
    ctx.fillStyle = stage.plateLight;
    ctx.fillRect(x, y, w, 1);
    ctx.fillStyle = stage.rivet;
    for (let rx = x + 6; rx < x + w - 2; rx += 16) ctx.fillRect(rx, y + 3, 2, 2);
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(x, y + 6, w, 1);
    for (let rx = x; rx < x + w; rx += 8) {
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(rx, y + 7, 4, 2);
      ctx.fillStyle = "#ffd43b";
      ctx.fillRect(rx + 4, y + 7, 4, 2);
    }
  }
  for (const p of stage.def.platforms) {
    const x = toPx(p.x1);
    const y = toPx(p.y);
    const w = toPx(p.x2) - x;
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(x - 1, y - 1, w + 2, 8);
    ctx.fillStyle = "#9aa5b1";
    ctx.fillRect(x, y, w, 6);
    ctx.fillStyle = "#d5dde5";
    ctx.fillRect(x, y, w, 1);
    ctx.fillStyle = "#5c6670";
    ctx.fillRect(x, y + 5, w, 1);
    for (let rx = x + 4; rx < x + w - 2; rx += 12) ctx.fillRect(rx, y + 2, 2, 2);
    // Little brackets underneath, and a loose wire.
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(x + 6, y + 7, 3, 3);
    ctx.fillRect(x + w - 9, y + 7, 3, 3);
    ctx.fillStyle = stage.plate;
    ctx.fillRect(x + w / 2 - 1, y + 7, 1, 4);
    ctx.fillRect(x + w / 2, y + 11, 1, 2);
  }
}

/** Where the ground is under a point, in pixels, or null if nothing is below. */
function groundBelow(stage: StageInfo, x: number, y: number): number | null {
  let best: number | null = null;
  for (const s of stage.def.solids) {
    const top = toPx(s.top);
    if (x >= toPx(s.left) && x <= toPx(s.right) && top >= y - 1 && (best === null || top < best)) best = top;
  }
  for (const p of stage.def.platforms) {
    const top = toPx(p.y);
    if (x >= toPx(p.x1) && x <= toPx(p.x2) && top >= y - 1 && (best === null || top < best)) best = top;
  }
  return best;
}

/** A soft shadow on the ground under each fighter, smaller the higher they are. */
function drawShadows(ctx: Ctx, s: SimState, cfg: MatchConfig, stage: StageInfo): void {
  ctx.save();
  ctx.fillStyle = OUTLINE;
  for (let i = 0; i < s.fighters.length; i++) {
    const f = s.fighters[i];
    if (f.action === Action.Dead) continue;
    const x = f.x / FP;
    const ground = groundBelow(stage, x, f.y / FP);
    if (ground === null) continue;
    const height = ground - f.y / FP;
    const size = Math.max(0.3, 1 - height / 120);
    const half = (toPx(cfg.chars[i].bodyW) / 2 + 3) * size;
    ctx.globalAlpha = 0.45 * size;
    ctx.beginPath();
    ctx.ellipse(x, ground + 0.5, half, 2.2 * size, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** A see-through bubble that shrinks as the shield wears down. */
function drawShield(ctx: Ctx, f: FighterState, c: CharacterDef): void {
  const h = toPx(c.bodyH);
  const cx = toPx(f.x);
  const cy = toPx(f.y) - (h >> 1);
  const r = Math.round((h / 2 + 6) * (0.55 + (0.45 * Math.max(0, f.shield)) / SHIELD_MAX));
  ctx.save();
  for (let dy = -r; dy <= r; dy++) {
    const half = Math.floor(Math.sqrt(r * r - dy * dy));
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = c.colors.trim;
    ctx.fillRect(cx - half, cy + dy, half * 2, 1);
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cx - half, cy + dy, 1, 1);
    ctx.fillRect(cx + half - 1, cy + dy, 1, 1);
  }
  ctx.restore();
}

function drawFighter(
  ctx: Ctx,
  s: SimState,
  index: number,
  c: CharacterDef,
  clock: number,
): void {
  const f = s.fighters[index];
  const tick = s.tick;
  if (f.action === Action.Dead) return;

  // The swing: a see-through box exactly where the attack can hit.
  const hit = activeHitbox(f, c);
  if (hit) {
    ctx.save();
    ctx.globalAlpha = 0.3;
    fillBox(ctx, hit, c.colors.trim);
    ctx.restore();
  }

  const grab = activeGrabBox(f, c);
  if (grab) {
    ctx.save();
    ctx.globalAlpha = 0.3;
    fillBox(ctx, grab, '#ffffff');
    ctx.restore();
  }

  ctx.save();
  if (f.invuln > 0 && (tick >> 2) % 2 === 0) ctx.globalAlpha = 0.4;
  if (isDodgeSafe(f)) ctx.globalAlpha = 0.45;
  const flash = f.action === Action.Hitstun && (tick >> 1) % 2 === 0;
  const pose = animate(index, f, c, s, clock);
  const x = f.x / FP;
  const y = f.y / FP;
  // Video frames if the character has them, otherwise the puppet.
  if (!drawClipFighter(ctx, index, c, f, pose, x, y, f.facing, flash, clock, s.winner)) {
    drawFighterArt(ctx, c, pose, x, y, f.facing, flash);
  }
  ctx.restore();
  drawHeld(ctx, f, c, pose, x, y, tick);
  drawSmear(ctx, index, x, y, f.facing);

  if (f.action === Action.Shield) drawShield(ctx, f, c);
}

/** The combo counters, beside the attacker's panel. */
function drawCombos(ctx: Ctx, cfg: MatchConfig, centers: readonly number[]): void {
  for (const combo of visibleCombos()) {
    const cx = centers[combo.attacker];
    if (cx === undefined) continue;
    ctx.save();
    ctx.globalAlpha = combo.fade;
    const color = cfg.chars[combo.attacker].colors.trim;
    const size = Math.round(16 + Math.min(10, combo.hits * 1.5) + combo.pop * 6);
    label(ctx, `${combo.hits} HITS`, cx, 290 - combo.pop * 3, size, combo.hits >= 5 ? '#ffd43b' : '#ffffff');
    label(ctx, `${Math.floor(combo.damage / 10)}% COMBO`, cx, 306, 9, color);
    if (combo.word) label(ctx, combo.word, cx, 270 - combo.pop * 4, 12, color);
    ctx.restore();
  }
}

function drawProjectiles(ctx: Ctx, s: SimState, cfg: MatchConfig): void {
  for (const p of s.projectiles) {
    const c = cfg.chars[p.owner];
    const shot = p.big ? c.superMove : c.special;
    if (shot.kind !== 'projectile' && shot.kind !== 'blast') continue;
    const box = projectileBox(p.x, p.y, shot.size);
    // A character with its own shot picture (a cat, a can...) shows that instead.
    if (!p.big && drawShot(ctx, c, p.x / FP, p.y / FP, shot.size / FP, p.vx < 0 ? -1 : 1, s.tick)) continue;
    const grow = (r: Rect, by: number): Rect => ({
      left: r.left - by,
      top: r.top - by,
      right: r.right + by,
      bottom: r.bottom + by,
    });
    fillBox(ctx, grow(box, 256), OUTLINE);
    fillBox(ctx, box, c.colors.trim);
    fillBox(ctx, grow(box, -768), '#ffffff');
    if (p.big) {
      // A super blast crackles: a flickering ring around it.
      ctx.save();
      ctx.globalAlpha = s.tick & 2 ? 0.7 : 0.35;
      fillBox(ctx, grow(box, 1024), c.colors.body);
      ctx.restore();
      fillBox(ctx, box, c.colors.trim);
      fillBox(ctx, grow(box, -1536), '#ffffff');
    }
  }
}

function drawDebug(ctx: Ctx, s: SimState, cfg: MatchConfig): void {
  for (let i = 0; i < s.fighters.length; i++) {
    const f = s.fighters[i];
    if (f.action === Action.Dead) continue;
    strokeBox(ctx, hurtbox(f, cfg.chars[i]), '#51cf66');
    const hit = activeHitbox(f, cfg.chars[i]);
    if (hit) strokeBox(ctx, hit, '#ff3b3b');
    const grab = activeGrabBox(f, cfg.chars[i]);
    if (grab) strokeBox(ctx, grab, '#ffffff');
  }
  for (const p of s.projectiles) {
    const sp = p.big ? cfg.chars[p.owner].superMove : cfg.chars[p.owner].special;
    if (sp.kind === 'projectile' || sp.kind === 'blast') strokeBox(ctx, projectileBox(p.x, p.y, sp.size), '#ff3b3b');
  }
  strokeBox(ctx, cfg.stage.blast, '#ff3b3b');
  ctx.font = `10px ${FONT}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`tick ${s.tick}`, 4, 4);
}

function damageColor(tenths: number): string {
  if (tenths >= 1200) return '#ff3b3b';
  if (tenths >= 800) return '#ff8c42';
  if (tenths >= 400) return '#ffd43b';
  return '#ffffff';
}

/** Where each player's panel sits along the bottom of the screen, for 2, 3 or 4 players. */
function hudCenters(players: number): number[] {
  if (players >= 4) return [80, 240, 400, 560];
  if (players === 3) return [120, 320, 520];
  return [200, 440];
}

function drawHud(ctx: Ctx, s: SimState, cfg: MatchConfig, net: NetView | null): void {
  const centers = hudCenters(s.fighters.length);
  for (let i = 0; i < s.fighters.length; i++) {
    const f = s.fighters[i];
    const c = cfg.chars[i];
    const cx = centers[i];
    ctx.save();
    // Out of stocks: the panel fades.
    if (f.stocks <= 0) ctx.globalAlpha = 0.45;
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(cx - 51, 313, 102, 42);
    ctx.fillStyle = c.colors.body;
    ctx.fillRect(cx - 50, 314, 100, 40);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(cx - 48, 316, 96, 36);
    const who = net ? (i === net.localPlayer ? 'YOU' : 'FRIEND') : `P${i + 1}`;
    label(ctx, `${who} ${c.name.toUpperCase()}`, cx, 322, 9, c.colors.trim);
    label(ctx, `${Math.floor(f.damage / 10)}%`, cx - 14, 339, 18, damageColor(f.damage));
    for (let k = 0; k < f.stocks; k++) {
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(cx + 15 + k * 10, 331, 8, 8);
      ctx.fillStyle = c.colors.trim;
      ctx.fillRect(cx + 16 + k * 10, 332, 6, 6);
    }
    // Shield strength.
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(cx + 15, 343, 30, 5);
    ctx.fillStyle = '#74c0fc';
    ctx.fillRect(cx + 16, 344, Math.round((28 * Math.max(0, f.shield)) / SHIELD_MAX), 3);
    // The super meter, across the bottom of the panel. It flashes when full.
    const full = f.meter >= METER_MAX;
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(cx - 48, 349, 96, 5);
    ctx.fillStyle = full ? (s.tick & 8 ? '#ffffff' : '#ffd43b') : '#ff922b';
    ctx.fillRect(cx - 47, 350, Math.round((94 * f.meter) / METER_MAX), 3);
    if (full) label(ctx, 'SUPER!', cx + 30, 322, 8, s.tick & 8 ? '#ffffff' : '#ffd43b');
    if (f.stocks <= 0) label(ctx, 'OUT', cx, 336, 16, '#ff6b6b');
    ctx.restore();
  }
}

/** Extra things to show during an online match. */
/**
 * Only the fighters and their shots, for the small practice stage. The
 * caller sets the view; there is no stage, no effects and no panels.
 * @param who draw only these fighters (all of them when it is not given)
 */
export function drawFighters(ctx: Ctx, s: SimState, cfg: MatchConfig, clock = s.tick, who?: readonly number[]): void {
  for (let i = 0; i < s.fighters.length; i++) {
    if (!who || who.includes(i)) drawFighter(ctx, s, i, cfg.chars[i], clock);
  }
  drawProjectiles(ctx, s, cfg);
}

export interface NetView {
  localPlayer: number;
  stalled: boolean;
  desynced: boolean;
}

/** Draw one frame of a running or finished match. */
export function drawMatch(
  ctx: Ctx,
  s: SimState,
  cfg: MatchConfig,
  stage: StageInfo,
  debug: boolean,
  net: NetView | null = null,
  paused = false,
  replay = false,
  canReplay = false,
  clock = s.tick,
): void {
  const [sx, sy] = shakeOffset();
  ctx.save();
  ctx.translate(sx, sy);
  drawBackground(ctx, stage);
  drawStage(ctx, stage);
  drawShadows(ctx, s, cfg, stage);
  if (s.superFreeze > 0) {
    // A super is starting: everything goes dark except the fighters.
    ctx.fillStyle = `rgba(10,6,20,${0.25 + 0.02 * s.superFreeze})`;
    ctx.fillRect(-16, -16, SCREEN_W + 32, SCREEN_H + 32);
  }
  for (let i = 0; i < s.fighters.length; i++) drawFighter(ctx, s, i, cfg.chars[i], clock);
  drawProjectiles(ctx, s, cfg);
  drawItems(ctx, s);
  drawEffects(ctx);
  if (debug) drawDebug(ctx, s, cfg);
  ctx.restore();
  drawHud(ctx, s, cfg, net);
  drawCombos(ctx, cfg, hudCenters(s.fighters.length));
  // The clock, counting down. It turns red for the last ten seconds.
  const left = Math.max(0, Math.ceil((MATCH_TICKS - s.tick) / 60));
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  // With three players the middle panel sits where the clock was, so it moves up.
  const clockY = s.fighters.length === 3 ? 12 : 334;
  label(ctx, time, SCREEN_W / 2, clockY, 14, left <= 10 ? '#ff6b6b' : '#ffffff');
  if (net?.desynced) label(ctx, 'OUT OF SYNC: PLEASE RESTART THE MATCH', SCREEN_W / 2, 20, 11, '#ff6b6b');
  else if (net?.stalled) label(ctx, 'WAITING FOR YOUR FRIEND...', SCREEN_W / 2, 20, 11, '#ffffff');

  if (replay) label(ctx, 'REPLAY', 40, 14, 12, '#ffd43b');
  if (paused && s.winner === Winner.None) {
    ctx.fillStyle = 'rgba(18,12,28,0.6)';
    ctx.fillRect(0, 120, SCREEN_W, 70);
    label(ctx, 'PAUSED', SCREEN_W / 2, 148, 30, '#ffffff');
    const how = isTouch ? 'FIGHT: GO ON    MENU: TITLE' : 'ENTER: GO ON    ESC: TITLE';
    label(ctx, how, SCREEN_W / 2, 174, 11, '#ffffff');
  }
  if (s.winner !== Winner.None) {
    ctx.fillStyle = 'rgba(18,12,28,0.6)';
    ctx.fillRect(0, 110, SCREEN_W, 90);
    const text =
      s.winner === Winner.Draw ? 'DRAW!' : `${cfg.chars[s.winner].name.toUpperCase()} WINS!`;
    const color = s.winner === Winner.Draw ? '#ffffff' : cfg.chars[s.winner].colors.trim;
    label(ctx, text, SCREEN_W / 2, 145, 34, color);
    if (s.fighters.length > 2) {
      // The places, in order.
      const places = placings(s);
      const order = places.map((_, i) => i).sort((a, b) => places[a] - places[b]);
      const words = ['1ST', '2ND', '3RD', '4TH'];
      const line = order.map((i) => `${words[places[i] - 1]} ${cfg.chars[i].name.toUpperCase()}`).join('   ');
      label(ctx, line, SCREEN_W / 2, 164, 9, '#ffffff');
    }
    const watch = canReplay ? (isTouch ? '    REPLAY: WATCH IT' : '    R: WATCH IT AGAIN') : '';
    const again = (isTouch ? 'FIGHT: AGAIN    MENU: TITLE' : 'ENTER: FIGHT AGAIN    ESC: TITLE') + watch;
    label(ctx, again, SCREEN_W / 2, 180, 11, '#ffffff');
  }
}

/** The how-to-play page. */
export function drawHelp(ctx: Ctx, stage: StageInfo): void {
  drawBackground(ctx, stage);
  ctx.fillStyle = 'rgba(18,12,28,0.82)';
  ctx.fillRect(30, 14, SCREEN_W - 60, SCREEN_H - 28);
  label(ctx, 'HOW TO PLAY', SCREEN_W / 2, 34, 22, '#ffd43b');
  const rows: [string, string][] = isTouch
    ? [
        ['GOAL', 'KNOCK THE OTHER FIGHTER OFF THE SCREEN. 3 LIVES EACH.'],
        ['DAMAGE', 'THE HIGHER YOUR %, THE FURTHER YOU FLY WHEN HIT.'],
        ['MOVE', 'ARROWS. HOLD JUMP FOR A HIGH JUMP, TAP FOR A HOP.'],
        ['HIT', 'ATTACK. HOLD AN ARROW FOR A DIFFERENT ATTACK.'],
        ['RUN + HIT', 'A DASH ATTACK.'],
        ['CHAIN', 'WHEN A HIT LANDS, HIT AGAIN WITH ANOTHER ARROW.'],
        ['SPC', 'YOUR SPECIAL POWER: A DASH, A LEAP OR A SHOT.'],
        ['SUPER', 'WHEN THE BAR IS FULL. HITTING FILLS IT.'],
        ['SHD', 'SHIELD. IT BLOCKS ATTACKS BUT WEARS DOWN.'],
        ['SHD + ARROW', 'ROLL OUT OF THE WAY.'],
        ['SHD + HIT', 'GRAB. IT GOES THROUGH A SHIELD.'],
        ['EDGE', 'FALL NEXT TO THE EDGE TO HANG ON. UP TO CLIMB.'],
        ['TIME', 'AFTER 3 MINUTES, WHOEVER IS AHEAD WINS.'],
      ]
    : [
        ['GOAL', 'KNOCK THE OTHER FIGHTER OFF THE SCREEN. 3 LIVES EACH.'],
        ['DAMAGE', 'THE HIGHER YOUR %, THE FURTHER YOU FLY WHEN HIT.'],
        ['P1 / P2', 'A D W S + F G H    /    ARROWS + K L ;'],
        ['JUMP', 'W OR UP. HOLD FOR A HIGH JUMP, TAP FOR A HOP.'],
        ['ATTACK', 'F OR K. UP, DOWN OR SIDE FOR A DIFFERENT ATTACK.'],
        ['DASH ATTACK', 'ATTACK WHILE RUNNING AT FULL SPEED.'],
        ['CHAIN', 'WHEN A HIT LANDS, ATTACK AGAIN WITH ANOTHER DIRECTION.'],
        ['SPECIAL', 'G OR L. A DASH, A LEAP OR A SHOT.'],
        ['SUPER', 'ATTACK + SPECIAL WHEN THE BAR IS FULL. HITS FILL IT.'],
        ['SHIELD', 'H OR ;  IT BLOCKS ATTACKS BUT WEARS DOWN.'],
        ['ROLL', 'SHIELD + LEFT OR RIGHT.'],
        ['GRAB', 'SHIELD + ATTACK. IT GOES THROUGH A SHIELD.'],
        ['EDGE', 'FALL NEXT TO THE EDGE TO HANG ON. UP TO CLIMB.'],
        ['TIME', 'AFTER 3 MINUTES, WHOEVER IS AHEAD WINS.'],
      ];
  rows.forEach(([name, text], i) => {
    const y = 58 + i * 17;
    ctx.font = `bold 10px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ff5d8f';
    ctx.fillText(name, 50, y);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, 160, y);
  });
  label(ctx, 'ATTACK BEATS GRAB.  GRAB BEATS SHIELD.  SHIELD BEATS ATTACK.', SCREEN_W / 2, 310, 10, '#ffd43b');
  label(ctx, isTouch ? 'TAP HELP TO GO BACK' : 'PRESS ANY KEY TO GO BACK', SCREEN_W / 2, 330, 10, '#b9a7d6');
}

const STAT_LABELS: [StatName, string][] = [
  ['speed', 'SPEED'],
  ['power', 'POWER'],
  ['weight', 'WEIGHT'],
  ['jump', 'JUMP'],
  ['reach', 'REACH'],
  ['size', 'SMALL'],
];

/** Stat bars: every fighter has the same 100 points to spend. */
export function drawStatBars(ctx: Ctx, c: CharacterDef, cx: number, top: number): void {
  STAT_LABELS.forEach(([name, text], i) => {
    const y = top + i * 9;
    ctx.font = `bold 8px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#b9a7d6';
    ctx.fillText(text, cx - 78, y);
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(cx - 40, y - 3, 82, 6);
    ctx.fillStyle = c.colors.body;
    ctx.fillRect(cx - 39, y - 2, c.stats[name] * 2, 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(c.stats[name]), cx + 48, y);
  });
}

/** One player on the title screen: who plays, and with which fighter. */
export interface TitleCard {
  c: CharacterDef;
  /** 1 to 4. */
  player: number;
  /** The keys that change this card's fighter. */
  keys: string;
  /** "A PERSON", "THE HARD COMPUTER" and so on. */
  who: string;
}

/** A small card for three or four players: no stat bars. */
function drawSmallPick(ctx: Ctx, card: TitleCard, cx: number, frame: number): void {
  const top = 84;
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(cx - 71, top - 1, 142, 172);
  ctx.fillStyle = 'rgba(58,37,80,0.9)';
  ctx.fillRect(cx - 70, top, 140, 170);
  label(ctx, `PLAYER ${card.player}`, cx, top + 9, 9, '#b9a7d6');
  label(ctx, card.keys, cx, top + 20, 7, '#b9a7d6');
  label(ctx, `< ${card.c.name.toUpperCase()} >`, cx, top + 34, 10, card.c.colors.trim);
  const facing = card.player % 2 === 1 ? 1 : -1;
  const pose = idlePose(card.c, frame);
  if (!drawClipFighter(ctx, 100 + card.player, card.c, null, pose, cx, top + 128, facing, false, frame)) {
    drawFighterArt(ctx, card.c, pose, cx, top + 128, facing, false);
  }
  label(ctx, card.who, cx, top + 150, 7, card.who === 'A PERSON' ? '#b9a7d6' : '#ffd43b');
}

/** One player's fighter choice on the title screen. */
function drawPick(
  ctx: Ctx,
  c: CharacterDef,
  cx: number,
  player: number,
  keys: string,
  frame: number,
): void {
  const top = 84;
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(cx - 91, top - 1, 182, 172);
  ctx.fillStyle = 'rgba(58,37,80,0.9)';
  ctx.fillRect(cx - 90, top, 180, 170);

  label(ctx, `PLAYER ${player}   ${keys}`, cx, top + 10, 9, '#b9a7d6');
  label(ctx, `< ${c.name.toUpperCase()} >`, cx, top + 26, 14, c.colors.trim);
  label(ctx, `BY ${c.author.toUpperCase()}`, cx, top + 40, 8, '#b9a7d6');
  const facing = player === 1 ? 1 : -1;
  const pose = idlePose(c, frame);
  if (!drawClipFighter(ctx, 100 + player, c, null, pose, cx, top + 106, facing, false, frame)) {
    drawFighterArt(ctx, c, pose, cx, top + 106, facing, false);
  }
  if (hasClips(c)) label(ctx, videoLookOn() ? 'VIDEO LOOK  (V: PUPPET)' : 'PUPPET LOOK  (V: VIDEO)', cx, top + 50, 7, '#ffd43b');
  drawStatBars(ctx, c, cx, top + 116);
}

/** Draw the title screen, where players pick fighters and a stage. */
export function drawTitle(
  ctx: Ctx,
  frame: number,
  cards: readonly TitleCard[],
  stage: StageInfo,
  rejectedCount: number,
  notice: string,
  items = false,
  extraHint = '',
): void {
  const picks = cards.map((card) => card.c);
  const cpuLabel = cards[1].who === 'A PERSON' ? '' : cards[1].who.replace(/^THE /, '');
  drawBackground(ctx, stage);
  const bounce = Math.floor(frame / 20) % 2;
  label(ctx, 'FIGHT', 222, 40 + bounce, 46, '#ff5d8f');
  label(ctx, 'FRIENDS', 400, 40 - bounce, 46, '#ffd43b');
  label(ctx, 'EVERY FIGHTER GETS THE SAME 100 POINTS', SCREEN_W / 2, 72, 9, '#b9a7d6');

  if (cards.length > 2) {
    const step = SCREEN_W / cards.length;
    cards.forEach((card, i) => drawSmallPick(ctx, card, step * (i + 0.5), frame));
  } else {
    drawPick(ctx, picks[0], 200, 1, 'A / D', frame);
    drawPick(ctx, picks[1], 440, 2, 'LEFT / RIGHT', frame);
    const who = cpuLabel ? `PLAYER 2 IS THE ${cpuLabel}` : 'PLAYER 2 IS A PERSON';
    label(ctx, `${who}   (P: CHANGE)`, 440, 262, 8, cpuLabel ? '#ffd43b' : '#b9a7d6');
    label(ctx, 'VS', SCREEN_W / 2, 168, 20, '#ffffff');
  }
  if (extraHint) label(ctx, extraHint, SCREEN_W / 2, 314, 7, '#b9a7d6');

  label(ctx, `STAGE: < ${stage.def.name.toUpperCase()} >  W / S`, 200, 262, 9, '#ffffff');
  label(ctx, `ITEMS: ${items ? 'ON' : 'OFF'}  (${isTouch ? 'ITEMS' : 'T'})`, SCREEN_W / 2, 270, 8, items ? '#ffd43b' : '#b9a7d6');
  const help = '#b9a7d6';
  if (isTouch) {
    label(ctx, 'LEFT / RIGHT: YOUR FIGHTER    UP / DOWN: STAGE', SCREEN_W / 2, 282, 9, help);
    label(ctx, 'FOE: THEIR FIGHTER    RIVAL: PERSON OR COMPUTER', SCREEN_W / 2, 293, 9, help);
    label(ctx, 'HIT: ATTACK   SPC: SPECIAL   SHD: SHIELD   SHD+HIT: GRAB', SCREEN_W / 2, 304, 9, help);
  } else {
    label(ctx, 'P1: A/D MOVE  W JUMP  F ATTACK  G SPECIAL  H SHIELD  H+F GRAB', SCREEN_W / 2, 282, 9, help);
    label(ctx, 'P2: ARROWS MOVE  K ATTACK  L SPECIAL  ; SHIELD  ;+K GRAB', SCREEN_W / 2, 293, 9, help);
    label(ctx, 'I: HOW TO PLAY   C: MAKE A FIGHTER (FROM A PHOTO)   O: PLAY ONLINE   M: SOUND', SCREEN_W / 2, 304, 9, help);
  }
  if (Math.floor(frame / 30) % 2 === 0) {
    const start = isTouch ? 'TAP FIGHT TO START' : 'PRESS ENTER TO FIGHT';
    label(ctx, start, SCREEN_W / 2, 326, 16, '#ffffff');
  }
  if (notice) {
    label(ctx, notice.toUpperCase(), SCREEN_W / 2, 348, 9, '#ffd43b');
  } else if (rejectedCount > 0) {
    const text = `${rejectedCount} CHARACTER${rejectedCount > 1 ? 'S' : ''} NOT ALLOWED. RUN: npm run check-character`;
    label(ctx, text, SCREEN_W / 2, 348, 8, '#ff6b6b');
  }
}
