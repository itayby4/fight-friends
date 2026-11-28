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
  SHIELD_MAX,
  type MatchConfig,
} from '../sim/sim';
import { Action, Winner, type FighterState, type Rect, type SimState } from '../sim/types';
import { animate, drawSmear } from './animator';
import { visibleCombos } from './combocounter';
import { drawEffects, shakeOffset } from './effects';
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

function drawBackground(ctx: Ctx, stage: StageInfo): void {
  ctx.fillStyle = stage.sky;
  ctx.fillRect(-16, -16, SCREEN_W + 32, SCREEN_H + 32);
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

function drawStage(ctx: Ctx, stage: StageInfo): void {
  for (const s of stage.def.solids) {
    const x = toPx(s.left);
    const y = toPx(s.top);
    const w = toPx(s.right) - x;
    const h = toPx(s.bottom) - y;
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = stage.ground;
    ctx.fillRect(x, y, w, h);
    // Top plate with rivets.
    ctx.fillStyle = stage.plate;
    ctx.fillRect(x, y, w, 6);
    ctx.fillStyle = stage.plateLight;
    ctx.fillRect(x, y, w, 1);
    ctx.fillStyle = stage.rivet;
    for (let rx = x + 6; rx < x + w - 2; rx += 16) ctx.fillRect(rx, y + 3, 2, 2);
    // Patches on the side.
    ctx.fillStyle = stage.groundDetail;
    for (let py = y + 14; py < y + h - 14; py += 26) {
      for (let px = x + 10; px < x + w - 24; px += 44) ctx.fillRect(px, py, 20, 12);
    }
  }
  for (const p of stage.def.platforms) {
    const x = toPx(p.x1);
    const y = toPx(p.y);
    const w = toPx(p.x2) - x;
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(x - 1, y - 1, w + 2, 7);
    ctx.fillStyle = '#9aa5b1';
    ctx.fillRect(x, y, w, 5);
    ctx.fillStyle = '#d5dde5';
    ctx.fillRect(x, y, w, 1);
    ctx.fillStyle = '#5c6670';
    for (let rx = x + 4; rx < x + w - 2; rx += 12) ctx.fillRect(rx, y + 2, 2, 2);
  }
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
  drawFighterArt(ctx, c, pose, x, y, f.facing, flash);
  ctx.restore();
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
    if (c.special.kind !== 'projectile') continue;
    const box = projectileBox(p.x, p.y, c.special.size);
    const grow = (r: Rect, by: number): Rect => ({
      left: r.left - by,
      top: r.top - by,
      right: r.right + by,
      bottom: r.bottom + by,
    });
    fillBox(ctx, grow(box, 256), OUTLINE);
    fillBox(ctx, box, c.colors.trim);
    fillBox(ctx, grow(box, -768), '#ffffff');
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
    const sp = cfg.chars[p.owner].special;
    if (sp.kind === 'projectile') strokeBox(ctx, projectileBox(p.x, p.y, sp.size), '#ff3b3b');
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

/** Where each player's panel sits along the bottom of the screen. */
const HUD_CENTERS = [200, 440];

function drawHud(ctx: Ctx, s: SimState, cfg: MatchConfig, net: NetView | null): void {
  const centers = HUD_CENTERS;
  for (let i = 0; i < s.fighters.length; i++) {
    const f = s.fighters[i];
    const c = cfg.chars[i];
    const cx = centers[i];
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
  }
}

/** Extra things to show during an online match. */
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
  for (let i = 0; i < s.fighters.length; i++) drawFighter(ctx, s, i, cfg.chars[i], clock);
  drawProjectiles(ctx, s, cfg);
  drawEffects(ctx);
  if (debug) drawDebug(ctx, s, cfg);
  ctx.restore();
  drawHud(ctx, s, cfg, net);
  drawCombos(ctx, cfg, HUD_CENTERS);
  // The clock, counting down. It turns red for the last ten seconds.
  const left = Math.max(0, Math.ceil((MATCH_TICKS - s.tick) / 60));
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  label(ctx, time, SCREEN_W / 2, 334, 14, left <= 10 ? '#ff6b6b' : '#ffffff');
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
        ['SPC', 'YOUR SPECIAL POWER: A DASH, A LEAP OR A SHOT.'],
        ['SHD', 'SHIELD. IT BLOCKS ATTACKS BUT WEARS DOWN.'],
        ['SHD + ARROW', 'ROLL OUT OF THE WAY.'],
        ['SHD + HIT', 'GRAB. IT GOES THROUGH A SHIELD.'],
        ['TIME', 'AFTER 3 MINUTES, WHOEVER IS AHEAD WINS.'],
      ]
    : [
        ['GOAL', 'KNOCK THE OTHER FIGHTER OFF THE SCREEN. 3 LIVES EACH.'],
        ['DAMAGE', 'THE HIGHER YOUR %, THE FURTHER YOU FLY WHEN HIT.'],
        ['P1 / P2', 'A D W S + F G H    /    ARROWS + K L ;'],
        ['JUMP', 'W OR UP. HOLD FOR A HIGH JUMP, TAP FOR A HOP.'],
        ['ATTACK', 'F OR K. HOLD A DIRECTION FOR A DIFFERENT ATTACK.'],
        ['SPECIAL', 'G OR L. A DASH, A LEAP OR A SHOT.'],
        ['SHIELD', 'H OR ;  IT BLOCKS ATTACKS BUT WEARS DOWN.'],
        ['ROLL', 'SHIELD + LEFT OR RIGHT.'],
        ['GRAB', 'SHIELD + ATTACK. IT GOES THROUGH A SHIELD.'],
        ['TIME', 'AFTER 3 MINUTES, WHOEVER IS AHEAD WINS.'],
      ];
  rows.forEach(([name, text], i) => {
    const y = 62 + i * 24;
    ctx.font = `bold 10px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ff5d8f';
    ctx.fillText(name, 50, y);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, 150, y);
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
  drawFighterArt(ctx, c, idlePose(c, frame), cx, top + 106, player === 1 ? 1 : -1, false);
  drawStatBars(ctx, c, cx, top + 116);
}

/** Draw the title screen, where players pick fighters and a stage. */
export function drawTitle(
  ctx: Ctx,
  frame: number,
  picks: readonly CharacterDef[],
  stage: StageInfo,
  rejectedCount: number,
  notice: string,
  cpuLabel: string,
): void {
  drawBackground(ctx, stage);
  const bounce = Math.floor(frame / 20) % 2;
  label(ctx, 'FIGHT', 222, 40 + bounce, 46, '#ff5d8f');
  label(ctx, 'FRIENDS', 400, 40 - bounce, 46, '#ffd43b');
  label(ctx, 'EVERY FIGHTER GETS THE SAME 100 POINTS', SCREEN_W / 2, 72, 9, '#b9a7d6');

  drawPick(ctx, picks[0], 200, 1, 'A / D', frame);
  drawPick(ctx, picks[1], 440, 2, 'LEFT / RIGHT', frame);
  const who = cpuLabel ? `PLAYER 2 IS THE ${cpuLabel}` : 'PLAYER 2 IS A PERSON';
  label(ctx, `${who}   (P: CHANGE)`, 440, 262, 8, cpuLabel ? '#ffd43b' : '#b9a7d6');
  label(ctx, 'VS', SCREEN_W / 2, 168, 20, '#ffffff');

  label(ctx, `STAGE: < ${stage.def.name.toUpperCase()} >  W / S`, 200, 262, 9, '#ffffff');
  const help = '#b9a7d6';
  if (isTouch) {
    label(ctx, 'LEFT / RIGHT: YOUR FIGHTER    UP / DOWN: STAGE', SCREEN_W / 2, 282, 9, help);
    label(ctx, 'FOE: THEIR FIGHTER    RIVAL: PERSON OR COMPUTER', SCREEN_W / 2, 293, 9, help);
    label(ctx, 'HIT: ATTACK   SPC: SPECIAL   SHD: SHIELD   SHD+HIT: GRAB', SCREEN_W / 2, 304, 9, help);
  } else {
    label(ctx, 'P1: A/D MOVE  W JUMP  F ATTACK  G SPECIAL  H SHIELD  H+F GRAB', SCREEN_W / 2, 282, 9, help);
    label(ctx, 'P2: ARROWS MOVE  K ATTACK  L SPECIAL  ; SHIELD  ;+K GRAB', SCREEN_W / 2, 293, 9, help);
    label(ctx, 'I: HOW TO PLAY   C: MAKE A CHARACTER   O: PLAY ONLINE   M: SOUND', SCREEN_W / 2, 304, 9, help);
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
