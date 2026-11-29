// Sparks, dust, knock-out blasts and screen shake. These are decoration:
// they react to what happened in the fight but never change it, so they may
// use random numbers freely.

import { toPx } from '../sim/fixed';
import type { SimEvent } from '../sim/types';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  size: number;
  color: string;
  gravity: number;
}

interface Popup {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
}

const particles: Particle[] = [];
const popups: Popup[] = [];
let shake = 0;

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function burst(
  x: number,
  y: number,
  count: number,
  speed: number,
  colors: string[],
  gravity: number,
  life: number,
): void {
  for (let i = 0; i < count; i++) {
    const angle = rand(0, Math.PI * 2);
    const v = rand(speed * 0.3, speed);
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * v,
      vy: Math.sin(angle) * v,
      life: Math.round(rand(life * 0.5, life)),
      size: Math.random() < 0.3 ? 3 : 2,
      color: colors[Math.floor(Math.random() * colors.length)],
      gravity,
    });
  }
}

/**
 * React to this tick's events. `colors` holds each player's trim colour, and
 * `superNames` what each player's super is called.
 */
export function addEffects(
  events: readonly SimEvent[],
  colors: readonly string[],
  superNames: readonly string[] = [],
): void {
  for (const e of events) {
    const x = toPx(e.x);
    const y = toPx(e.y);
    if (e.type === 'hit') {
      const big = e.power / 10;
      burst(x, y, 6 + Math.round(big), 2 + big / 5, ['#ffffff', '#ffe066', '#ff922b'], 0.15, 22);
      shake = Math.max(shake, Math.min(7, 1 + big / 3));
    } else if (e.type === 'block') {
      burst(x, y, 6, 2, ['#ffffff', colors[e.player]], 0, 12);
      shake = Math.max(shake, 1);
    } else if (e.type === 'shieldbreak') {
      burst(x, y - 20, 30, 4, ['#ffffff', colors[e.player], '#74c0fc'], 0.1, 40);
      shake = Math.max(shake, 6);
      popups.push({ x, y: y - 60, text: 'SHIELD BREAK!', color: '#74c0fc', life: 70 });
    } else if (e.type === 'ko') {
      // A column of scrap shooting back in from the edge of the screen.
      const cx = Math.max(8, Math.min(632, x));
      const cy = Math.max(8, Math.min(352, y));
      burst(cx, cy, 60, 7, ['#ffffff', colors[e.player], '#ffe066', '#ff6b6b'], 0.05, 55);
      shake = Math.max(shake, 10);
      const px = Math.max(60, Math.min(580, x));
      const py = Math.max(50, Math.min(280, y));
      popups.push({ x: px, y: py, text: 'KO!', color: colors[e.player], life: 80 });
    } else if (e.type === 'jump') {
      burst(x, y, 4, 1.2, ['#b9a7d6', '#d5dde5'], 0, 12);
    } else if (e.type === 'land') {
      burst(x, y, 6, 1.5, ['#b9a7d6', '#d5dde5'], 0, 14);
    } else if (e.type === 'super') {
      burst(x, y, 40, 5, ['#ffffff', '#ffd43b', colors[e.player]], 0, 30);
      shake = Math.max(shake, 5);
      const px = Math.max(90, Math.min(550, x));
      popups.push({ x: px, y: Math.max(40, y - 40), text: `${superNames[e.player] ?? 'SUPER'}!`, color: colors[e.player], life: 70 });
    } else if (e.type === 'boom') {
      burst(x, y, 50, 6, ['#ffffff', '#ffd43b', '#ff922b', '#c92a2a', '#495057'], 0.08, 40);
      shake = Math.max(shake, 9);
      popups.push({ x, y: y - 20, text: 'BOOM!', color: '#ff922b', life: 50 });
    } else if (e.type === 'item') {
      burst(x, y - 6, 10, 2, ['#ffffff', '#ffd43b'], 0, 16);
      const text = e.power === 0 ? '+FOOD' : e.power === 1 ? 'BAT!' : 'BOMB!';
      popups.push({ x, y: y - 26, text, color: '#ffd43b', life: 40 });
    } else if (e.type === 'ledge') {
      burst(x, y, 4, 1, ['#d5dde5'], 0, 10);
    } else if (e.type === 'dodge') {
      burst(x, y - 10, 5, 1.5, ['#d5dde5'], 0, 12);
    }
  }
}

/** A puff of dust kicked up behind running feet. Position in units, `dir` is -1 or 1. */
export function addDust(ux: number, uy: number, dir: number): void {
  const x = toPx(ux);
  const y = toPx(uy);
  for (let i = 0; i < 5; i++) {
    particles.push({
      x: x + dir * rand(2, 6),
      y: y - rand(0, 2),
      vx: dir * rand(0.4, 1.4),
      vy: -rand(0.2, 0.8),
      life: Math.round(rand(8, 16)),
      size: Math.random() < 0.4 ? 3 : 2,
      color: Math.random() < 0.5 ? '#b9a7d6' : '#d5dde5',
      gravity: 0.02,
    });
  }
}

/** Move the effects forward by one tick. */
export function updateEffects(): void {
  for (const p of particles) {
    p.x += p.vx;
    p.y += p.vy;
    p.vy += p.gravity;
    p.vx *= 0.94;
    p.life--;
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    if (particles[i].life <= 0) particles.splice(i, 1);
  }
  for (const p of popups) {
    p.y -= 0.4;
    p.life--;
  }
  for (let i = popups.length - 1; i >= 0; i--) {
    if (popups[i].life <= 0) popups.splice(i, 1);
  }
  shake *= 0.85;
  if (shake < 0.3) shake = 0;
}

/** How far to push the picture this frame, in whole pixels. */
export function shakeOffset(): [number, number] {
  if (shake === 0) return [0, 0];
  return [Math.round(rand(-shake, shake)), Math.round(rand(-shake, shake))];
}

export function drawEffects(ctx: CanvasRenderingContext2D): void {
  for (const p of particles) {
    ctx.fillStyle = p.color;
    ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const p of popups) {
    const big = p.text === 'KO!';
    const loud = big || p.life > 40 && p.text.endsWith('!') && p.text.length > 6;
    ctx.font = (big ? 'bold 30px' : loud ? 'bold 18px' : 'bold 14px') + ' "Courier New", monospace';
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    ctx.fillStyle = '#1a1423';
    ctx.fillText(p.text, x + 2, y + 2);
    ctx.fillStyle = p.life % 8 < 4 ? '#ffffff' : p.color;
    ctx.fillText(p.text, x, y);
  }
}

export function clearEffects(): void {
  particles.length = 0;
  popups.length = 0;
  shake = 0;
}
