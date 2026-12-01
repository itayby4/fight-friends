// Drawing the arena: the level, the fighters as puppets with the junk in their
// hands, the shots and the flying bits, and the screens between rounds (the
// winner zoom, the wipe, the score screen and the winners' stand). Also the
// arena lobby, the challenge list and the arena help page.

import { CHALLENGES, MEDAL_NAMES, type ChallengeDef } from '../../arena/challenges';
import { JUMP, scoreEveryOf, targetOf, WIPE_T } from '../../arena/sim';
import { SCREEN_H as H, SCREEN_W as W, type ArenaConfig, type ArenaFighter, type ArenaItem, type ArenaState } from '../../arena/types';
import { WEAPON_ORDER, WEAPONS } from '../../arena/weapons';
import { aimsUp, handOffset, heldItem } from '../../arena/world';
import type { CharacterDef } from '../../sim/character';
import { Action, type FighterState } from '../../sim/types';
import { drawFighterArt } from '../puppet';
import { endPose, idlePose, poseOf, skeletonOf, type Pose } from '../sprites';
import { drawBackdrop, drawFlag, drawLoose, drawPad, drawTiles, OUTLINE, PLAYER_COLORS, spriteOf, text, themeOf } from './art';
import { arenaBits, arenaShake } from './effects';

type Ctx = CanvasRenderingContext2D;

/** Every body is drawn this many pixels high: in the arena all bodies are the same. */
const DRAW_H = 44;

export interface ArenaView {
  chars: readonly CharacterDef[];
  /** The label over each fighter at the start of a round: P1, or the computer's name. */
  tags: readonly string[];
  frame: number;
  paused: boolean;
  /** Online: who this computer plays, and whether the connection is in trouble. */
  net: { local: number; stalled: boolean; desynced: boolean } | null;
  challenge: ChallengeDef | null;
}

function scaleOf(c: CharacterDef): number {
  return DRAW_H / Math.max(20, c.bodyH / 256);
}

function easeInOut(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

/** The puppet pose of an arena fighter: run, jump and fall from the brawl poses, plus holding things. */
function poseFor(s: ArenaState, f: ArenaFighter, c: CharacterDef, frame: number): Pose {
  const scale = scaleOf(c);
  const down = f.ragdoll > 0 || !f.alive;
  const fake = {
    x: f.x,
    y: f.y,
    vx: f.vx,
    vy: Math.round((f.vy / JUMP) * c.jumpVel),
    facing: f.facing,
    grounded: f.grounded,
    action: down ? Action.Hitstun : Action.Free,
    move: 0,
    moveFrame: 0,
    timer: 0,
  } as unknown as FighterState;
  const pose = poseOf(fake, c, frame);
  pose.shout = f.shoutT > 0;
  if (down) {
    pose.spin = f.spin / 1000;
    return pose;
  }
  if (f.crouch) {
    pose.bob = (f.slide ? 9 : 8) / scale;
    pose.tilt = f.slide ? 0.45 : 0.3;
    pose.legs = [
      { dx: -5, lift: 0 },
      { dx: f.slide ? 9 : 5, lift: f.slide ? 2 : 0 },
    ];
  }
  const it = heldItem(s, f);
  if (it) {
    const [hx, hy] = handOffset(s, f);
    if (it.kind === 'r' && f.swing > 0) {
      // The rebar goes up and comes down in front.
      const sk = skeletonOf(c, pose);
      const shoulder = sk.frontArm.shoulder;
      const reach = sk.armLen * 0.95;
      const t = 1 - f.swing / 18;
      const a = 1.6 - t * 2.6;
      pose.front = { x: shoulder[0] + Math.cos(a) * reach, y: shoulder[1] + Math.sin(a) * reach, size: 3 };
    } else {
      pose.front = { x: hx / 256 / scale, y: hy / 256 / scale, size: 3 };
      // Long guns and the crate take both hands.
      if ('nasvkl'.includes(it.kind) || it.kind === 'c') pose.back = { x: (hx / 256 - 7) / scale, y: (hy / 256 - 1) / scale };
    }
  }
  return pose;
}

/** Where the drawn front hand is, in screen pixels. */
function drawnHand(s: ArenaState, f: ArenaFighter, c: CharacterDef, pose: Pose): { x: number; y: number } {
  const scale = scaleOf(c);
  const it = heldItem(s, f);
  if (it?.kind === 'r' && f.swing > 0) {
    const sk = skeletonOf(c, pose);
    return { x: f.x / 256 + f.facing * sk.frontArm.hand[0] * scale, y: f.y / 256 - sk.frontArm.hand[1] * scale };
  }
  const [hx, hy] = handOffset(s, f);
  return { x: (f.x + f.facing * hx) / 256, y: (f.y - hy) / 256 };
}

function drawHeld(ctx: Ctx, s: ArenaState, f: ArenaFighter, it: ArenaItem, hand: { x: number; y: number }, frame: number): void {
  const img = spriteOf(it.kind);
  const def = WEAPONS[it.kind];
  ctx.save();
  ctx.translate(Math.round(hand.x), Math.round(hand.y));
  ctx.scale(f.facing, 1);
  if (it.kind === 'r' && f.swing > 0) ctx.rotate(-1.4 + (1 - f.swing / 18) * 2.6);
  else if (aimsUp(s, f)) ctx.rotate(-Math.PI / 2);
  else if (it.kind === 'd' && f.swing > 0) ctx.translate(4, 0);
  ctx.drawImage(img, -def.hx, -def.hy);
  ctx.restore();
  if (it.kind === 'b' && it.fuse > 0 && (it.fuse >> 3) % 2) {
    ctx.fillStyle = '#ff6b6b';
    ctx.fillRect(Math.round(hand.x) - 1, Math.round(hand.y) - 9, 2, 2);
  }
  void frame;
}

function drawFighter(ctx: Ctx, s: ArenaState, f: ArenaFighter, c: CharacterDef, frame: number): void {
  const pose = poseFor(s, f, c, frame);
  const scale = scaleOf(c);
  const x = f.x / 256;
  let feet = f.y / 256;
  if (!f.alive || f.ragdoll > 0) {
    // A tumbling body turns around its middle; lift it so it lies on the floor.
    const tip = Math.abs(Math.sin(f.spin / 1000));
    feet += tip * (DRAW_H / 2 - 7);
  }
  ctx.save();
  ctx.translate(Math.round(x), Math.round(feet));
  ctx.scale(scale, scale);
  drawFighterArt(ctx, c, pose, 0, 0, f.facing, false);
  ctx.restore();
  if (!f.alive || f.ragdoll > 0) return;
  if (f.helmet) {
    const sk = skeletonOf(c, pose);
    const img = spriteOf('h');
    const hx = x + f.facing * sk.neck[0] * scale;
    const hy = feet - (sk.neck[1] + sk.headH) * scale - 4;
    ctx.drawImage(img, Math.round(hx - 6), Math.round(hy));
  }
  if (f.boots) {
    ctx.fillStyle = '#4dabf7';
    ctx.fillRect(Math.round(x) - 7, Math.round(feet) - 3, 14, 3);
    ctx.fillStyle = OUTLINE;
    for (let i = -6; i <= 6; i += 3) ctx.fillRect(Math.round(x) + i, Math.round(feet) - 1, 1, 1);
  }
  const it = heldItem(s, f);
  if (it) drawHeld(ctx, s, f, it, drawnHand(s, f, c, pose), frame);
}

function drawTag(ctx: Ctx, f: ArenaFighter, label: string, color: string): void {
  const x = Math.round(f.x / 256);
  const top = Math.round(f.y / 256) - 60;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x - 4, top);
  ctx.lineTo(x + 4, top);
  ctx.lineTo(x, top + 5);
  ctx.fill();
  text(ctx, label, x, top - 7, 9, color);
}

function bubble(ctx: Ctx, s: string, x: number, y: number, edge: string): void {
  ctx.font = `bold 9px "Courier New", monospace`;
  const w = Math.ceil(ctx.measureText(s).width) + 8;
  const l = Math.round(x - w / 2);
  const t = Math.round(y - 7);
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(l - 1, t - 1, w + 2, 15);
  ctx.fillStyle = '#fff8e7';
  ctx.fillRect(l, t, w, 13);
  ctx.fillStyle = edge;
  ctx.fillRect(l, t + 12, w, 1);
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(Math.round(x) - 1, t + 14, 3, 2);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(s, x, t + 7);
}

/** The level, the things on it, the fighters, the shots and the bits. */
function drawWorld(ctx: Ctx, s: ArenaState, cfg: ArenaConfig, view: ArenaView): void {
  const def = cfg.levels[s.level];
  const theme = themeOf(def.theme);
  drawBackdrop(ctx, theme);
  drawTiles(ctx, s.tiles, theme);
  if (s.flagX >= 0) drawFlag(ctx, s.flagX / 256, s.flagY / 256, view.frame);
  for (const it of s.items) {
    if (it.holder >= 0) continue;
    const fixed = WEAPONS[it.kind]?.fixed;
    if (it.onPad && it.kind !== 'c' && !fixed) drawPad(ctx, it.x / 256, it.y / 256, view.frame);
    const bob = it.onPad && !fixed ? Math.round(Math.sin(view.frame / 14) * 1.5) - 4 : 0;
    const flip = it.kind === 'x' ? it.facing < 0 : it.vx < 0;
    drawLoose(ctx, it.kind, it.x / 256, it.y / 256, it.spin / 1000, flip, bob);
    if (it.kind === 'b' && it.fuse > 0 && (it.fuse >> 3) % 2) {
      ctx.fillStyle = '#ff6b6b';
      ctx.fillRect(Math.round(it.x / 256) - 1, Math.round(it.y / 256) - 14, 2, 2);
    }
  }
  const tags = s.phase === 'fight' && s.roundTick < 110 && !s.challenge;
  // The fallen first, so the living are drawn on top of them.
  s.fighters.forEach((f, i) => {
    if (!f.alive && view.chars[i]) drawFighter(ctx, s, f, view.chars[i], view.frame + i * 17);
  });
  s.fighters.forEach((f, i) => {
    if (!f.alive || !view.chars[i]) return;
    drawFighter(ctx, s, f, view.chars[i], view.frame + i * 17);
    if (tags) drawTag(ctx, f, view.tags[i] ?? `P${i + 1}`, PLAYER_COLORS[i]);
  });
  for (const b of s.shots) {
    const x = Math.round(b.x / 256);
    const y = Math.round(b.y / 256);
    const dir = Math.sign(b.vx) || 1;
    const up = Math.abs(b.vy) > Math.abs(b.vx);
    if (b.kind === 'n') {
      ctx.fillStyle = '#adb5bd';
      if (up) ctx.fillRect(x, y, 1, 5);
      else ctx.fillRect(x - dir * 5, y, 5, 1);
      ctx.fillStyle = '#fff';
      ctx.fillRect(x, y, up ? 1 : 2, up ? 2 : 1);
    } else if (b.kind === 'v') {
      ctx.fillStyle = 'rgba(255,240,200,0.5)';
      if (up) ctx.fillRect(x - 1, y, 3, 14);
      else ctx.fillRect(x - dir * 14, y - 1, 14, 3);
      ctx.fillStyle = '#ffd43b';
      ctx.fillRect(x - 1, y - 1, 3, 3);
    } else if (b.kind === 'k') {
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(x - 3, y - 2, 6, 4);
      ctx.fillStyle = '#e03131';
      ctx.fillRect(x - 2, y - 1, 4, 2);
      ctx.fillStyle = (view.frame >> 1) % 2 ? '#ffd43b' : '#ff922b';
      ctx.fillRect(x - dir * 4, y - 1, 2, 2);
    } else {
      ctx.fillStyle = '#ffe066';
      ctx.fillRect(x - dir, y, 3, 1);
      ctx.fillStyle = '#fff';
      ctx.fillRect(x, y, 1, 1);
    }
  }
  for (const p of arenaBits()) {
    if (p.text) {
      ctx.globalAlpha = Math.min(1, p.life / 10);
      bubble(ctx, p.text, p.x, p.y, p.edge ?? '#fff');
      ctx.globalAlpha = 1;
      continue;
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, (p.life / p.max) * 1.6));
    ctx.fillStyle = p.color;
    const size = Math.max(1, Math.round(p.size * (p.grav < 0 ? p.life / p.max + 0.4 : 1)));
    ctx.fillRect(Math.round(p.x - size / 2), Math.round(p.y - size / 2), size, size);
  }
  ctx.globalAlpha = 1;
}

/** Draw one frame of an arena match, with all the screens between rounds. */
export function drawArena(ctx: Ctx, s: ArenaState, cfg: ArenaConfig, view: ArenaView): void {
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  if (s.phase === 'scores' || s.phase === 'match') {
    drawWorld(ctx, s, cfg, view);
    if (s.phase === 'scores') drawScores(ctx, s, cfg, view, s.phaseT);
    else drawStand(ctx, s, cfg, view, s.phaseT);
    ctx.restore();
    return;
  }
  let zoom = 1;
  let cx = W / 2;
  let cy = H / 2;
  if ((s.phase === 'end' || s.phase === 'over') && s.winner >= 0) {
    const t = easeInOut(Math.min(1, (s.phase === 'over' ? 26 : s.phaseT) / 26));
    const f = s.fighters[s.winner];
    zoom = 1 + t * 1.6;
    cx = W / 2 + (f.x / 256 - W / 2) * t;
    cy = H / 2 + (f.y / 256 - 28 - H / 2) * t;
    // Keep the picture on the level.
    const halfW = W / 2 / zoom;
    const halfH = H / 2 / zoom;
    cx = Math.max(halfW, Math.min(W - halfW, cx));
    cy = Math.max(halfH, Math.min(H - halfH, cy));
  }
  const shake = view.paused ? 0 : arenaShake();
  const sx = shake ? (Math.random() - 0.5) * shake : 0;
  const sy = shake ? (Math.random() - 0.5) * shake : 0;
  ctx.translate(W / 2 + sx, H / 2 + sy);
  ctx.scale(zoom, zoom);
  ctx.translate(-cx, -cy);
  drawWorld(ctx, s, cfg, view);
  ctx.restore();
  ctx.save();
  if (s.phase === 'end' || s.phase === 'over') {
    const t = Math.min(1, (s.phase === 'over' ? 26 : s.phaseT) / 26);
    const bar = Math.round(34 * t);
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(0, 0, W, bar);
    ctx.fillRect(0, H - bar, W, bar);
    if (!s.challenge && s.phaseT > 20) {
      const who = s.winner >= 0 ? view.chars[s.winner] : null;
      const line = who ? `${who.name.toUpperCase()} WINS THE ROUND` : 'NOBODY IS LEFT';
      text(ctx, line, W / 2, H - 17, 16, who ? PLAYER_COLORS[s.winner] : '#dee2e6');
    }
  }
  if (s.phase === 'wipe') drawWipe(ctx, s, cfg);
  if (s.phase === 'fight' && s.roundTick < 80 && !s.challenge) {
    ctx.globalAlpha = s.roundTick < 60 ? 1 : 1 - (s.roundTick - 60) / 20;
    text(ctx, `ROUND ${s.round}`, 8, 12, 10, '#fff8e7', 'left');
    text(ctx, cfg.levels[s.level].name, W - 8, 12, 10, '#fff8e7', 'right');
    ctx.globalAlpha = 1;
  }
  if (s.challenge && view.challenge) drawChallengeBar(ctx, s, cfg, view.challenge);
  if (view.net?.stalled) text(ctx, 'WAITING FOR THE OTHERS...', W / 2, 40, 12, '#ffd43b');
  if (view.net?.desynced) text(ctx, 'THE COMPUTERS DISAGREE ABOUT THE MATCH', W / 2, 56, 10, '#ff6b6b');
  if (view.paused) {
    ctx.fillStyle = 'rgba(16,8,24,0.6)';
    ctx.fillRect(0, 0, W, H);
    text(ctx, 'PAUSED', W / 2, H / 2 - 12, 28, '#fff8e7');
    text(ctx, 'ENTER: GO ON    ESC: BACK TO THE LOBBY', W / 2, H / 2 + 18, 10, '#ced4da');
  }
  ctx.restore();
}

function drawWipe(ctx: Ctx, s: ArenaState, cfg: ArenaConfig): void {
  // Diagonal bands close over the old level and open on the next one.
  const half = WIPE_T / 2;
  const t = s.phaseT < half ? s.phaseT / half : 1 - (s.phaseT - half) / half;
  const cover = easeInOut(Math.min(1, t * 1.15));
  ctx.fillStyle = OUTLINE;
  const band = 40;
  for (let i = -2; i < W / band + 12; i++) {
    const w = band * cover;
    ctx.beginPath();
    ctx.moveTo(i * band - 120, H);
    ctx.lineTo(i * band - 120 + w, H);
    ctx.lineTo(i * band + w, 0);
    ctx.lineTo(i * band, 0);
    ctx.fill();
  }
  if (cover > 0.9) {
    const before = s.phaseT < half;
    text(ctx, `ROUND ${before ? s.round + 1 : s.round}`, W / 2, H / 2 - 10, 28, '#fff8e7');
    if (!before) text(ctx, cfg.levels[s.level].name, W / 2, H / 2 + 18, 10, '#ffb347');
  }
}

function portrait(ctx: Ctx, c: CharacterDef, x: number, y: number, size: number, tick: number, won: boolean | null, shout = false): void {
  ctx.save();
  ctx.translate(x, y);
  const scale = (size * DRAW_H) / Math.max(20, c.bodyH / 256);
  ctx.scale(scale, scale);
  const pose = won === null ? idlePose(c, tick) : endPose(c, tick, won);
  if (shout || (won && (tick >> 5) % 3 === 0)) pose.shout = true;
  drawFighterArt(ctx, c, pose, 0, 0, 1, false);
  ctx.restore();
}

/** The score screen between rounds: the first time anyone sees the score. */
function drawScores(ctx: Ctx, s: ArenaState, cfg: ArenaConfig, view: ArenaView, t: number): void {
  ctx.fillStyle = 'rgba(16,8,24,0.86)';
  ctx.fillRect(0, 0, W, H);
  const target = targetOf(cfg);
  text(ctx, 'SCORES', W / 2, 30, 26, '#fff8e7');
  text(ctx, `AFTER ROUND ${s.round} · FIRST TO ${target} · NEXT SCORES IN ${scoreEveryOf(cfg)} ROUNDS`, W / 2, 54, 9, '#ffb347');
  const rows = s.fighters.map((f, i) => ({ f, i })).sort((a, b) => b.f.score - a.f.score || a.i - b.i);
  const rowH = Math.min(62, Math.floor(250 / rows.length));
  rows.forEach(({ f, i }, n) => {
    const c = view.chars[i];
    const y = 76 + n * rowH;
    ctx.fillStyle = n === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.03)';
    ctx.fillRect(60, y, W - 120, rowH - 8);
    ctx.fillStyle = PLAYER_COLORS[i];
    ctx.fillRect(60, y, 3, rowH - 8);
    ctx.save();
    ctx.beginPath();
    ctx.rect(66, y, 70, rowH - 8);
    ctx.clip();
    if (c) portrait(ctx, c, 101, y + rowH - 10, 0.95, view.frame + i * 17, null, f.shoutT > 0);
    ctx.restore();
    text(ctx, (c?.name ?? `PLAYER ${i + 1}`).toUpperCase(), 150, y + 16, 16, '#fff8e7', 'left');
    const note = f.kills ? `${f.kills} TAKEDOWN${f.kills === 1 ? '' : 'S'}` : 'NO TAKEDOWNS YET';
    const shouts = f.shouts ? ` · ${f.shouts} SHOUT${f.shouts === 1 ? '' : 'S'}` : '';
    text(ctx, `P${i + 1} · ${note}${shouts}`, 150, y + 36, 9, '#ced4da', 'left');
    // One pip per point. A point won in the last round lands last, with a pop.
    const pip = Math.max(6, Math.min(18, Math.floor(190 / target) - 3));
    for (let p = 0; p < target; p++) {
      const px = 380 + p * (pip + 3);
      const py = y + 14 + Math.floor((20 - pip) / 2);
      const has = p < f.score;
      const fresh = has && p === f.score - 1 && i === s.lastWinner;
      const show = !fresh || t > 30;
      ctx.fillStyle = OUTLINE;
      ctx.fillRect(px - 1, py - 1, pip + 2, pip + 2);
      ctx.fillStyle = has && show ? PLAYER_COLORS[i] : '#2d2438';
      const pop = fresh && t > 30 && t < 42 ? 2 : 0;
      ctx.fillRect(px - pop, py - pop, pip + pop * 2, pip + pop * 2);
      if (has && show) {
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fillRect(px - pop, py - pop, pip + pop * 2, 2);
      }
    }
  });
  if ((t >> 4) % 2) text(ctx, 'PRESS USE TO GO ON', W / 2, H - 16, 10, '#ced4da');
}

/** The winners' stand at the end of a match. */
function drawStand(ctx: Ctx, s: ArenaState, cfg: ArenaConfig, view: ArenaView, t: number): void {
  ctx.fillStyle = 'rgba(16,8,24,0.82)';
  ctx.fillRect(0, 0, W, H);
  const order = s.fighters.map((f, i) => ({ f, i })).sort((a, b) => b.f.score - a.f.score || a.i - b.i);
  const champ = order.find((o) => o.i === s.winner) ?? order[0];
  const others = order.filter((o) => o !== champ);
  const stands = [
    { x: W / 2, h: 70, o: champ },
    { x: W / 2 - 130, h: 46, o: others[0] },
    { x: W / 2 + 130, h: 30, o: others[1] },
  ];
  const ground = 300;
  for (const st of stands) {
    if (!st.o) continue;
    const c = view.chars[st.o.i];
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(st.x - 46, ground - st.h - 1, 92, st.h + 1);
    ctx.fillStyle = '#d9621f';
    ctx.fillRect(st.x - 45, ground - st.h, 90, 6);
    ctx.fillStyle = '#ffb347';
    ctx.fillRect(st.x - 45, ground - st.h, 90, 1);
    ctx.fillStyle = '#6b4a3a';
    ctx.fillRect(st.x - 45, ground - st.h + 6, 90, st.h - 6);
    if (c) portrait(ctx, c, st.x, ground - st.h, st.o === champ ? 1.5 : 1.15, view.frame + st.o.i * 11, st.o === champ);
    text(ctx, `${st.o.f.score}`, st.x, ground - st.h + 26, 16, PLAYER_COLORS[st.o.i]);
  }
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(0, ground, W, H - ground);
  const champName = (view.chars[champ.i]?.name ?? `PLAYER ${champ.i + 1}`).toUpperCase();
  text(ctx, `${champName} WINS THE MATCH`, W / 2, 30, 24, PLAYER_COLORS[champ.i]);
  const name = (i: number) => (view.chars[i]?.name ?? `P${i + 1}`).toUpperCase();
  const best = (key: 'kills' | 'shouts' | 'falls') => order.slice().sort((a, b) => b.f[key] - a.f[key])[0];
  const most = best('kills');
  const loud = best('shouts');
  const faller = best('falls');
  const awards = [
    most?.f.kills ? `MOST TAKEDOWNS: ${name(most.i)} (${most.f.kills})` : '',
    loud?.f.shouts ? `LOUDEST: ${name(loud.i)} (${loud.f.shouts} SHOUTS)` : '',
    faller?.f.falls ? `FELL OFF MOST: ${name(faller.i)} (${faller.f.falls})` : '',
  ].filter(Boolean);
  awards.forEach((a, i) => text(ctx, a, W / 2, 318 + i * 13, 9, '#ced4da'));
  void cfg;
  if (t > 60 && (t >> 4) % 2) text(ctx, 'PRESS USE FOR A NEW MATCH    ESC: LOBBY', W / 2, 56, 10, '#ffb347');
}

/** The goal and the clock of a challenge, at the top. */
function drawChallengeBar(ctx: Ctx, s: ArenaState, cfg: ArenaConfig, def: ChallengeDef): void {
  const c = s.challenge!;
  ctx.fillStyle = 'rgba(16,8,24,0.7)';
  ctx.fillRect(0, 0, W, 22);
  text(ctx, def.name, 8, 11, 10, '#ffd43b', 'left');
  const goal =
    cfg.challenge?.goal === 'reach' ? (c.count ? 'FLAG!' : 'REACH THE FLAG') : `${c.count} / ${c.total}`;
  text(ctx, goal, W / 2, 11, 10, '#fff8e7');
  const secs = (c.done || c.failed ? c.time : s.roundTick) / 60;
  const left = Math.max(0, ((cfg.challenge?.limit ?? 0) - s.roundTick) / 60);
  text(ctx, `${secs.toFixed(1)} S   (${Math.ceil(left)} LEFT)`, W - 8, 11, 10, '#fff8e7', 'right');
}

// ------------------------------------------------------------------ the lobby

export interface BayView {
  kind: 'empty' | 'person' | 'computer';
  char: CharacterDef | null;
  /** The keys or pad of a person. */
  device: string;
  /** The strength of a computer, 1 to 3. */
  level: number;
}

export interface LobbyView {
  bays: BayView[];
  /** A line about the levels and the rules of the match. */
  rules: string;
  notice: string;
  touch: boolean;
  medals: number;
}

const BOT_NAMES = ['', 'EASY', 'NORMAL', 'HARD'];

export function drawArenaLobby(ctx: Ctx, lobby: LobbyView, frame: number): void {
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  drawBackdrop(ctx, themeOf('junkyard'));
  ctx.fillStyle = 'rgba(16,8,24,0.62)';
  ctx.fillRect(0, 0, W, H);
  const bounce = Math.floor(frame / 20) % 2;
  text(ctx, 'ARENA', W / 2, 24 + bounce, 30, '#ffb347');
  text(ctx, 'ONE HIT · JUNK WEAPONS · LAST ONE STANDING', W / 2, 48, 9, '#fff8e7');
  lobby.bays.forEach((b, i) => {
    const x = 26 + i * 148;
    const y = 62;
    const w = 136;
    const h = 214;
    ctx.fillStyle = OUTLINE;
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    ctx.fillStyle = b.kind === 'empty' ? '#1f1729' : '#2a1d38';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = PLAYER_COLORS[i];
    ctx.fillRect(x, y, w, 18);
    text(ctx, `P${i + 1}`, x + 6, y + 9, 10, '#fff8e7', 'left');
    const who = b.kind === 'person' ? b.device : b.kind === 'computer' ? `${BOT_NAMES[b.level]} COMPUTER` : '';
    if (who) text(ctx, who, x + w - 6, y + 9, 8, '#fff8e7', 'right');
    if (b.kind !== 'empty' && b.char) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(x + 28, y + 150, 80, 6);
      portrait(ctx, b.char, x + w / 2, y + 152, 1.9, frame + i * 13, null);
      text(ctx, `< ${b.char.name.toUpperCase()} >`, x + w / 2, y + 168, 10, '#fff8e7');
      text(ctx, b.char.shout, x + w / 2, y + 182, 9, '#ced4da');
      ctx.fillStyle = b.kind === 'person' ? PLAYER_COLORS[i] : '#495057';
      ctx.fillRect(x + 10, y + h - 24, w - 20, 16);
      const keys = b.kind === 'person' ? (lobby.touch ? 'READY' : 'LEFT/RIGHT: FIGHTER') : `${i + 1}: STRENGTH`;
      text(ctx, keys, x + w / 2, y + h - 16, 8, b.kind === 'person' ? OUTLINE : '#fff8e7');
    } else {
      ctx.strokeStyle = '#6c5a80';
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(x + 12.5, y + 30.5, w - 25, 120);
      ctx.setLineDash([]);
      text(ctx, lobby.touch ? 'TAP P' + (i + 1) : 'PRESS USE', x + w / 2, y + 80, 10, '#fff8e7');
      text(ctx, 'TO JOIN', x + w / 2, y + 96, 10, '#fff8e7');
      text(ctx, lobby.touch ? '' : 'F, K OR A GAMEPAD', x + w / 2, y + 116, 8, '#ced4da');
      ctx.fillStyle = '#495057';
      ctx.fillRect(x + 10, y + h - 24, w - 20, 16);
      text(ctx, `${i + 1}: ADD THE COMPUTER`, x + w / 2, y + h - 16, 8, '#fff8e7');
    }
  });
  text(ctx, lobby.rules, W / 2, 294, 9, '#ced4da');
  const help = lobby.touch
    ? 'USE  GRAB  FALL  SHOUT    FIGHT: START    MENU: BRAWL'
    : 'C: FIGHTER FROM A PHOTO   N: LEVEL WORKSHOP   Q: CHALLENGES   O: ONLINE   I: HOW TO PLAY   TAB: BRAWL';
  text(ctx, help, W / 2, 310, 8, '#b9a7d6');
  if (lobby.notice) text(ctx, lobby.notice.toUpperCase(), W / 2, 328, 9, '#ffd43b');
  else if ((frame >> 5) % 2) text(ctx, lobby.touch ? 'TAP FIGHT TO START' : 'PRESS ENTER TO START', W / 2, 330, 14, '#ffffff');
  if (lobby.medals > 0) text(ctx, `MEDALS: ${lobby.medals}`, W - 8, 350, 8, '#ffd43b', 'right');
  ctx.restore();
}

// ------------------------------------------------------------------ the challenge list

/** Split text into lines that fit a width. */
function wrap(ctx: Ctx, s: string, width: number, size: number): string[] {
  ctx.font = `bold ${size}px "Courier New", monospace`;
  const words = s.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width && line) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

const MEDAL_COLORS = ['#495057', '#c08457', '#ced4da', '#ffd43b'];

export function drawChallengeMenu(ctx: Ctx, best: readonly number[], selected: number, frame: number, notice: string): void {
  ctx.save();
  drawBackdrop(ctx, themeOf('towers'));
  ctx.fillStyle = 'rgba(16,8,24,0.72)';
  ctx.fillRect(0, 0, W, H);
  const total = best.reduce((a, b) => a + b, 0);
  text(ctx, 'CHALLENGES', W / 2, 22, 24, '#ffb347');
  text(ctx, `ONE PLAYER · ${total} OF ${CHALLENGES.length * 3} MEDALS`, W / 2, 44, 9, '#fff8e7');
  CHALLENGES.forEach((def, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = 20 + col * 204;
    const y = 60 + row * 124;
    const w = 192;
    const h = 114;
    const locked = total < def.needs;
    const on = i === selected;
    ctx.fillStyle = on ? '#ffd43b' : OUTLINE;
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    ctx.fillStyle = locked ? '#1f1729' : '#2a1d38';
    ctx.fillRect(x, y, w, h);
    text(ctx, def.name, x + 8, y + 14, 12, locked ? '#868e96' : '#fff8e7', 'left');
    const lines = locked ? [`OPENS AFTER ${def.needs} MEDALS.`] : wrap(ctx, def.note.toUpperCase(), w - 16, 8);
    lines.slice(0, 5).forEach((line, n) => text(ctx, line, x + 8, y + 32 + n * 11, 8, '#ced4da', 'left'));
    for (let m = 1; m <= 3; m++) {
      const mx = x + 8 + (m - 1) * 60;
      const got = best[i] >= m;
      ctx.fillStyle = got ? MEDAL_COLORS[m] : '#3a2f48';
      ctx.fillRect(mx, y + h - 22, 54, 14);
      const what = def.match ? (m === 1 ? 'WIN' : `+${m === 2 ? def.silver : def.gold}`) : m === 1 ? 'DONE' : `${m === 2 ? def.silver : def.gold}S`;
      text(ctx, `${MEDAL_NAMES[m][0]} ${what}`, mx + 27, y + h - 15, 8, got ? OUTLINE : '#868e96');
    }
  });
  const hint = 'ARROWS: CHOOSE    ENTER OR USE: PLAY    ESC: BACK';
  text(ctx, notice ? notice.toUpperCase() : hint, W / 2, 312, 9, notice ? '#ffd43b' : '#b9a7d6');
  void frame;
  ctx.restore();
}

/** The end of a challenge: done or not, the time, and the medal. */
export function drawChallengeResult(ctx: Ctx, def: ChallengeDef, done: boolean, value: number, medal: number, best: number, frame: number): void {
  ctx.save();
  ctx.fillStyle = 'rgba(16,8,24,0.78)';
  ctx.fillRect(140, 100, 360, 150);
  ctx.strokeStyle = medal ? MEDAL_COLORS[medal] : '#6c5a80';
  ctx.lineWidth = 2;
  ctx.strokeRect(141, 101, 358, 148);
  text(ctx, def.name, W / 2, 122, 16, '#fff8e7');
  if (done) {
    const line = def.match ? `YOU WON BY ${value}` : `DONE IN ${value.toFixed(1)} SECONDS`;
    text(ctx, line, W / 2, 150, 12, '#ced4da');
    text(ctx, `${MEDAL_NAMES[medal]} MEDAL`, W / 2, 180, 22, MEDAL_COLORS[medal]);
  } else {
    text(ctx, def.match ? 'NOT THIS TIME' : 'NOT DONE', W / 2, 160, 20, '#ff6b6b');
  }
  if (best > 0) text(ctx, `YOUR BEST: ${MEDAL_NAMES[best]}`, W / 2, 208, 9, '#ced4da');
  if ((frame >> 4) % 2) text(ctx, 'ENTER: TRY AGAIN    ESC: CHALLENGES', W / 2, 232, 9, '#ffb347');
  ctx.restore();
}

// ------------------------------------------------------------------ help

export function drawArenaHelp(ctx: Ctx, touch: boolean): void {
  ctx.save();
  ctx.fillStyle = '#120c1c';
  ctx.fillRect(0, 0, W, H);
  text(ctx, 'HOW THE ARENA WORKS', W / 2, 18, 16, '#ffb347');
  const rules = [
    'ONE HIT TAKES A FIGHTER OUT. THE LAST ONE STANDING WINS THE ROUND.',
    'EVERYONE STARTS WITH EMPTY HANDS: RUN FOR THE JUNK ON THE LEVEL.',
    'THE SCORE SHOWS EVERY 5 ROUNDS. THE FIRST TO WIN 10 ROUNDS WINS.',
  ];
  rules.forEach((r, i) => text(ctx, r, W / 2, 38 + i * 12, 8, '#fff8e7'));
  const keys = touch
    ? [['ARROWS', 'MOVE, JUMP (HOLD: FLOAT), CROUCH'], ['USE', 'FIRE, SWING, LIGHT'], ['GRAB', 'PICK UP, THROW (+UP: HIGH)'], ['FALL', 'RAGDOLL, AND GET UP'], ['SHOUT', 'SHOUT YOUR WORD']]
    : [
        ['W A S D / ARROWS', 'MOVE, JUMP (HOLD: FLOAT), CROUCH, SLIDE'],
        ['F / K', 'USE: FIRE, SWING, LIGHT A BOMB'],
        ['G / L', 'GRAB: PICK UP, THROW (+UP: HIGH, +DOWN: SET DOWN)'],
        ['H / ;', 'FALL OVER ON PURPOSE, AND GET UP'],
        ["E / '", 'SHOUT YOUR WORD'],
        ['DOWN + JUMP', 'DROP THROUGH A THIN PLATFORM'],
      ];
  keys.forEach(([k, v], i) => {
    text(ctx, k, 150, 82 + i * 12, 8, '#ffd43b', 'right');
    text(ctx, v, 160, 82 + i * 12, 8, '#ced4da', 'left');
  });
  WEAPON_ORDER.forEach((kind, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const x = 24 + col * 310;
    const y = 166 + row * 28;
    const img = spriteOf(kind);
    ctx.drawImage(img, x + 14 - Math.floor(img.width / 2), y + 8 - Math.floor(img.height / 2));
    const def = WEAPONS[kind];
    text(ctx, def.name, x + 34, y + 3, 8, '#fff8e7', 'left');
    wrap(ctx, def.note.toUpperCase(), 260, 7)
      .slice(0, 2)
      .forEach((line, n) => text(ctx, line, x + 34, y + 13 + n * 8, 7, '#b9a7d6', 'left'));
  });
  text(ctx, 'ANY KEY: BACK', W / 2, 352, 8, '#b9a7d6');
  ctx.restore();
}
