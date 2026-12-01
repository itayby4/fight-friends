// Flying bits for the arena: dust, sparks, glass, junk, smoke and shout
// bubbles. They are only a look. They come from the events of the
// simulation and use ordinary random numbers, so they never change a match.

import type { ArenaEvent, ArenaState } from '../../arena/types';
import type { CharacterDef } from '../../sim/character';

export interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: string;
  size: number;
  grav: number;
  /** A shout bubble instead of a dot. */
  text?: string;
  /** For a bubble: the player colour on its edge. */
  edge?: string;
}

const bits: Bit[] = [];
let shake = 0;

export function arenaBits(): readonly Bit[] {
  return bits;
}

/** How much the picture shakes now, in pixels. */
export function arenaShake(): number {
  return shake;
}

export function clearArenaEffects(): void {
  bits.length = 0;
  shake = 0;
}

const r = Math.random;

function burst(x: number, y: number, n: number, colors: string[], speed: number, up: number, grav: number, life: number, size = 2): void {
  for (let i = 0; i < n; i++) {
    bits.push({
      x,
      y,
      vx: (r() - 0.5) * speed,
      vy: -r() * up - 0.5,
      life: life * (0.6 + r() * 0.6),
      max: life,
      color: colors[i % colors.length],
      size,
      grav,
    });
  }
}

/**
 * Turn this tick's events into flying bits.
 * @param colors each player's colour
 */
export function addArenaEffects(events: readonly ArenaEvent[], chars: readonly CharacterDef[], colors: readonly string[]): void {
  for (const e of events) {
    switch (e.type) {
      case 'jump':
      case 'land':
        burst(e.x, e.y - 1, e.type === 'jump' ? 4 : 3, ['rgba(230,220,210,0.7)'], 2, 0.8, 0, 18);
        break;
      case 'shot':
      case 'rivet':
      case 'rocket':
        bits.push({ x: e.x, y: e.y, vx: 0, vy: 0, life: 4, max: 4, color: '#fff3bf', size: e.type === 'rivet' ? 8 : 6, grav: 0 });
        if (e.type === 'rivet') shake = Math.max(shake, 2);
        break;
      case 'blast':
        bits.push({ x: e.x, y: e.y, vx: 0, vy: 0, life: 5, max: 5, color: '#fff3bf', size: 10, grav: 0 });
        burst(e.x, e.y, 6, ['#adb5bd', '#ced4da'], 2, 1, -0.02, 22, 3);
        shake = Math.max(shake, 3);
        break;
      case 'ting':
        burst(e.x, e.y, 3, ['#ffe066', '#fff3bf'], 3, 1.5, 0.1, 10, 1);
        break;
      case 'glass':
        burst(e.x, e.y, 9, ['rgba(190,235,255,0.9)', 'rgba(230,248,255,0.9)'], 3, 2, 0.2, 40);
        break;
      case 'crate':
        burst(e.x, e.y, 10, ['#8b5a2b', '#d9a066'], 4, 3.5, 0.22, 45, 3);
        break;
      case 'target':
        burst(e.x, e.y, 10, e.kind === 'x' ? ['#495057', '#868e96', '#e03131'] : ['#e03131', '#ced4da', '#fff8e7'], 4, 3.5, 0.22, 45, 2);
        break;
      case 'boom': {
        const size = e.size ?? 40;
        for (let i = 0; i < size * 0.6; i++) {
          const a = r() * Math.PI * 2;
          const v = r() * size * 0.1;
          bits.push({
            x: e.x,
            y: e.y,
            vx: Math.cos(a) * v,
            vy: Math.sin(a) * v - 1,
            life: 20 + r() * 25,
            max: 45,
            color: ['#fff3bf', '#ffd43b', '#ff922b', '#e8590c', '#495057'][i % 5],
            size: 3 + r() * (size / 9),
            grav: -0.03,
          });
        }
        shake = Math.max(shake, size > 40 ? 9 : 6);
        break;
      }
      case 'down': {
        const c = chars[e.p];
        const cs = c ? [c.colors.body, c.colors.trim, '#ced4da', '#ffd43b'] : ['#ced4da', '#ffd43b'];
        for (let i = 0; i < 14; i++) {
          bits.push({
            x: e.x,
            y: e.y,
            vx: (r() - 0.5) * 5 + (e.vx ?? 0) * 0.3,
            vy: -r() * 4.5 - 1,
            life: 40 + r() * 30,
            max: 70,
            color: cs[i % cs.length],
            size: 2,
            grav: 0.22,
          });
        }
        shake = Math.max(shake, 4);
        break;
      }
      case 'shout': {
        const c = chars[e.p];
        bits.push({ x: e.x, y: e.y, vx: 0, vy: -0.25, life: 40, max: 40, color: '#fff8e7', size: 0, grav: 0, text: c?.shout ?? 'HEY!', edge: colors[e.p] });
        break;
      }
      case 'blow': {
        const dir = e.kind === 'left' ? -1 : e.kind === 'right' ? 1 : 0;
        for (let i = 0; i < 3; i++) {
          bits.push({
            x: e.x,
            y: e.y + (r() - 0.5) * 16,
            vx: dir * (3 + r() * 2),
            vy: dir === 0 ? -3 - r() * 2 : (r() - 0.5) * 0.6,
            life: 16,
            max: 16,
            color: ['#a9e34b', '#e9fac8', '#d8f5a2'][i % 3],
            size: 2,
            grav: 0,
          });
        }
        break;
      }
      case 'pick':
        burst(e.x, e.y - 6, 4, ['#fff3bf'], 2, 1.5, 0, 12, 1);
        break;
      case 'helmet':
        burst(e.x, e.y, 5, ['#ffe066', '#ced4da'], 3, 2, 0.15, 14, 1);
        break;
      case 'flag':
        burst(e.x, e.y, 30, ['#ffd43b', '#ff5fa2', '#3dd6ff', '#9be15d'], 6, 5, 0.15, 60);
        break;
      case 'bonk':
        burst(e.x, e.y, 4, ['#fff8e7'], 3, 2, 0.1, 12, 2);
        break;
      default:
        break;
    }
  }
}

/** Move the bits one tick, and add smoke behind rockets and sparks on lit fuses. */
export function updateArenaEffects(state: ArenaState | null): void {
  if (state) {
    for (const s of state.shots) {
      if (s.kind === 'k' && Math.random() < 0.8) {
        bits.push({ x: s.x / 256, y: s.y / 256, vx: (r() - 0.5) * 0.4, vy: -0.2, life: 18, max: 18, color: 'rgba(200,200,210,0.6)', size: 3, grav: -0.01 });
      }
    }
    for (const it of state.items) {
      if (it.kind === 'b' && it.fuse > 0 && it.fuse % 5 === 0) {
        bits.push({ x: it.x / 256, y: it.y / 256 - 10, vx: (r() - 0.5) * 0.6, vy: -0.6, life: 14, max: 14, color: '#ffd43b', size: 2, grav: 0 });
      }
    }
  }
  for (const b of bits) {
    b.x += b.vx;
    b.y += b.vy;
    b.vy += b.grav;
    b.life--;
  }
  for (let i = bits.length - 1; i >= 0; i--) if (bits[i].life <= 0) bits.splice(i, 1);
  if (bits.length > 900) bits.splice(0, bits.length - 900);
  shake *= 0.85;
  if (shake < 0.3) shake = 0;
}
