// Pictures for the arena: the junk weapons as small pixel drawings, the level
// tiles in the colours of each stage, and the stage background pictures.
//
// The hold points and muzzles of the pictures match the numbers in
// src/arena/weapons.ts, which the simulation uses.

import { COLS, ROWS, TILE, TOP, Tile, type LevelDef } from '../../arena/types';
import { WEAPONS } from '../../arena/weapons';
import { stages } from '../stages';

type Ctx = CanvasRenderingContext2D;

export const OUTLINE = '#1b1020';
export const FONT = '"Courier New", monospace';
/** Player colours: the name tag, the pointer and the score bar. */
export const PLAYER_COLORS = ['#ff8a3d', '#3dd6ff', '#9be15d', '#ff5fa2'];

export interface Theme {
  art: string;
  ground: string;
  groundDetail: string;
  plate: string;
  plateLight: string;
  rivet: string;
  shade: string;
}

const SHADES: Record<string, string> = {
  junkyard: 'rgba(20,8,30,0.30)',
  rooftop: 'rgba(8,14,30,0.30)',
  towers: 'rgba(30,8,20,0.30)',
};

/** The colours of a level look, taken from the brawl stage of the same look. */
export function themeOf(name: string): Theme {
  const stage = stages.find((s) => s.art === name) ?? stages[0];
  return {
    art: stage.art,
    ground: stage.ground,
    groundDetail: stage.groundDetail,
    plate: stage.plate,
    plateLight: stage.plateLight,
    rivet: stage.rivet,
    shade: SHADES[stage.art] ?? SHADES.junkyard,
  };
}

const ART = import.meta.glob<string>('../stages/art/*.png', { eager: true, query: '?url', import: 'default' });
const pictures = new Map<string, HTMLImageElement>();

/** The background picture of a look, or null while it loads. */
export function backgroundOf(name: string): HTMLImageElement | null {
  const url = ART[`../stages/art/${name}.png`];
  if (!url) return null;
  let img = pictures.get(name);
  if (!img) {
    img = new Image();
    img.src = url;
    pictures.set(name, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}

const PAL: Record<string, string> = {
  K: OUTLINE,
  Y: '#ffd43b',
  O: '#e8590c',
  R: '#e03131',
  D: '#495057',
  G: '#868e96',
  S: '#ced4da',
  W: '#8b5a2b',
  L: '#d9a066',
  T: '#ffb347',
  B: '#4dabf7',
  N: '#51cf66',
  M: '#fff8e7',
  P: '#f783ac',
};

/** The pictures, one letter per pixel (see PAL). They face right. */
const SPRITES: Record<string, string[]> = {
  n: ['.KKKKKKKKKKKK.', 'KYYYYYYYYYSSSK', 'KYYYYYYYYYKKKK', 'KYYKKKKKKKK...', '.KYYK.........', '.KYYK.........', '..KK..........'],
  a: [
    '.KKKKKKKKKKKKKKKK.',
    'KBBBBBBBBBBBBBSSSK',
    'KBBBBBBBBBBBBBKKKK',
    'KBBKKKKKKKKKKK....',
    '.KBBKSKSKSKSK.....',
    '.KBBK.K.K.K.......',
    '..KK..............',
  ],
  s: [
    '.KKKKKKKKKKKKKKKKKKK',
    'KRRRRRRRDDDDDDDDDDDK',
    'KRRRRRRRKKKKKKKKKKKK',
    'KRWWKRRRK...........',
    '.KWWWKKK............',
    '..KWWK..............',
    '...KK...............',
  ],
  v: [
    '..KKKKKKKKKKKKKKKKKKKKK.',
    '.KWWWWDDDDDDDDDDDDDDDSSK',
    'KWWWWWDDDDDDKKKKKKKKKKKK',
    'KWWKKKDDDKKK............',
    'KKK..KDDK...............',
    '.....KDDK...............',
    '......KK................',
  ],
  k: [
    'KKKKKKKKKKKK.',
    'KRRRRRRRYYYYK',
    'KRMMRRRRKKKKK',
    'KRRRRRRRYYYYK',
    'KRMMRRRRKKKKK',
    'KRRRRRRRK....',
    'KKKKKKKKK....',
  ],
  b: ['...T..', '...K..', '.KKKK.', 'KDDDDK', 'KSSSSK', 'KSGSSK', 'KSGSSK', 'KDDDDK', '.KKKK.'],
  r: [
    '.KK......................',
    'KDDKKKKKKKKKKKKKKKKKKKKK.',
    'KBBKOORWOORWOORWOORWOORWK',
    'KDDKKKKKKKKKKKKKKKKKKKKK.',
    '.KK......................',
  ],
  l: [
    '..KKKKKK...........',
    '.KNNNNNNKKKKKKKKKKK',
    'KNNNNNNNNDDDDDDDDDK',
    'KNNKKNNNKKKKKKKKKKK',
    'KNK..KNNK..........',
    'KNK..KNNK..........',
    '.K....KK...........',
  ],
  d: [
    '..KKK..',
    '.KSSSK.',
    'KSSSGSK',
    'KSSSGSK',
    'KSSSGSK',
    'KDSSGSK',
    'KDSSGSK',
    'KDSSGSK',
    'KDSSGSK',
    'KDSSGSK',
    'KSSSGSK',
    'KSSSGSK',
    'KSSSGSK',
    'KSSSGSK',
    '.KSSSK.',
    '..KKK..',
  ],
  c: [
    'KKKKKKKKKKKKKK',
    'KLLLLLLLLLLLLK',
    'KLWWWWWWWWWWLK',
    'KLWLWWWWWWLWLK',
    'KLWWLWWWWLWWLK',
    'KLWWWLWWLWWWLK',
    'KLWWWWLLWWWWLK',
    'KLWWWWLLWWWWLK',
    'KLWWWLWWLWWWLK',
    'KLWWLWWWWLWWLK',
    'KLWLWWWWWWLWLK',
    'KLWWWWWWWWWWLK',
    'KLLLLLLLLLLLLK',
    'KKKKKKKKKKKKKK',
  ],
  h: ['..KKKKKKKK..', '.KSSSSSSSSK.', '.KSGSSSSSSK.', '.KSGSSSSSSK.', 'KKKKKKKKKKKK', 'KDDDDDDDDDDK', '.KKKKKKKKKK.'],
  j: ['.KKKK......', '.KBBK......', '.KBBKKKK...', '.KBBBBBBK..', 'KKKKKKKKKK.', '.K.K.K.K...', '..K.K.K....', '.KKKKKKK...'],
  o: [
    '.KKKKK.',
    'KSSSSSK',
    'KRRRRRK',
    'KRMMRRK',
    'KRRRRRK',
    'KRRRRRK',
    'KRMMRRK',
    'KRRRRRK',
    'KSSSSSK',
    '.KKKKK.',
    ...Array.from({ length: 18 }, () => '..KWK..'),
    '.KKKKK.',
    'KLLLLLK',
  ],
  x: [
    '....KKKK......',
    '...KDDDDK.....',
    '..KDDRRDDKKKKK',
    '..KDDRRDDDDDSK',
    '..KDDDDDDKKKKK',
    '...KDDDDK.....',
    '....KKKK......',
    '.....KK.......',
    '....KDDK......',
    '...KDDDDK.....',
    '..KKKKKKKK....',
  ],
};

const spriteCache = new Map<string, HTMLCanvasElement>();

/** The picture of a thing, as a small canvas. */
export function spriteOf(kind: string): HTMLCanvasElement {
  let cv = spriteCache.get(kind);
  if (cv) return cv;
  const rows = SPRITES[kind] ?? SPRITES.c;
  cv = document.createElement('canvas');
  cv.width = rows[0].length;
  cv.height = rows.length;
  const g = cv.getContext('2d')!;
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const col = PAL[row[x]];
      if (!col) continue;
      g.fillStyle = col;
      g.fillRect(x, y, 1, 1);
    }
  });
  spriteCache.set(kind, cv);
  return cv;
}

/** A picture of a thing as an image address, for the menus of the workshop. */
export function spriteUrl(kind: string): string {
  return spriteOf(kind).toDataURL();
}

/** Where the hand holds a thing, in its picture. */
export function holdPoint(kind: string): [number, number] {
  const def = WEAPONS[kind];
  return def ? [def.hx, def.hy] : [0, 0];
}

/** Text with a dark outline, in the game's font. */
export function text(
  ctx: Ctx,
  s: string,
  x: number,
  y: number,
  size: number,
  color: string,
  align: CanvasTextAlign = 'center',
): void {
  ctx.font = `bold ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = OUTLINE;
  ctx.fillText(s, x + 1, y + 1);
  ctx.fillText(s, x - 1, y);
  ctx.fillText(s, x + 1, y);
  ctx.fillText(s, x, y - 1);
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}

/** Draw the background picture of a look, darkened a little so the tiles stand out. */
export function drawBackdrop(ctx: Ctx, theme: Theme): void {
  const art = backgroundOf(theme.art);
  if (art) ctx.drawImage(art, -8, -5, 640 + 16, 360 + 10);
  else {
    ctx.fillStyle = '#2b1b3d';
    ctx.fillRect(0, 0, 640, 360);
  }
  ctx.fillStyle = theme.shade;
  ctx.fillRect(0, 0, 640, 360);
}

/** Draw the tiles of a level. `tiles` may differ from the level text: glass breaks. */
export function drawTiles(ctx: Ctx, tiles: readonly number[], theme: Theme): void {
  const tileAt = (c: number, r: number, outside: number) =>
    c < 0 || c >= COLS || r < 0 || r >= ROWS ? outside : tiles[r * COLS + c];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const t = tiles[r * COLS + c];
      if (!t) continue;
      const x = c * TILE;
      const y = TOP + r * TILE;
      if (t === Tile.Solid) {
        ctx.fillStyle = theme.ground;
        ctx.fillRect(x, y, TILE, TILE);
        // Bricks: two rows per tile, every second row moved by half a brick.
        ctx.fillStyle = theme.groundDetail;
        ctx.fillRect(x, y + 7, TILE, 1);
        ctx.fillRect(x, y + 15, TILE, 1);
        ctx.fillRect(x + (r % 2 ? 4 : 12), y, 1, 7);
        ctx.fillRect(x + (r % 2 ? 12 : 4), y + 8, 1, 7);
        const h = (c * 73 + r * 37) % 11;
        if (h < 3) ctx.fillRect(x + 6 + h, y + 3, 2, 1);
        if (tileAt(c, r - 1, 0) !== Tile.Solid) {
          ctx.fillStyle = theme.plate;
          ctx.fillRect(x, y, TILE, 5);
          ctx.fillStyle = theme.plateLight;
          ctx.fillRect(x, y, TILE, 1);
          ctx.fillStyle = theme.rivet;
          ctx.fillRect(x + 3, y + 2, 1, 1);
          ctx.fillRect(x + 12, y + 2, 1, 1);
          ctx.fillStyle = OUTLINE;
          ctx.fillRect(x, y + 5, TILE, 1);
        }
        ctx.fillStyle = OUTLINE;
        if (tileAt(c - 1, r, Tile.Solid) !== Tile.Solid) ctx.fillRect(x, y, 1, TILE);
        if (tileAt(c + 1, r, Tile.Solid) !== Tile.Solid) ctx.fillRect(x + TILE - 1, y, 1, TILE);
        if (tileAt(c, r + 1, Tile.Solid) !== Tile.Solid) ctx.fillRect(x, y + TILE - 1, TILE, 1);
      } else if (t === Tile.OneWay) {
        ctx.fillStyle = OUTLINE;
        ctx.fillRect(x, y, TILE, 6);
        ctx.fillStyle = theme.plate;
        ctx.fillRect(x, y + 1, TILE, 4);
        ctx.fillStyle = theme.plateLight;
        ctx.fillRect(x, y + 1, TILE, 1);
        ctx.fillStyle = theme.rivet;
        ctx.fillRect(x + 4, y + 3, 1, 1);
        ctx.fillRect(x + 11, y + 3, 1, 1);
      } else if (t === Tile.Glass) {
        ctx.fillStyle = 'rgba(160,225,255,0.28)';
        ctx.fillRect(x + 1, y, TILE - 2, TILE);
        ctx.fillStyle = 'rgba(230,248,255,0.65)';
        ctx.fillRect(x + 4 + ((r * 3) % 5), y + 3, 1, 6);
        ctx.fillRect(x + 6 + ((r * 3) % 5), y + 2, 1, 3);
        ctx.fillStyle = 'rgba(40,60,80,0.9)';
        const left = tileAt(c - 1, r, 0) === Tile.Glass;
        const right = tileAt(c + 1, r, 0) === Tile.Glass;
        const up = tileAt(c, r - 1, 0) === Tile.Glass;
        const down = tileAt(c, r + 1, 0) === Tile.Glass;
        if (!left) ctx.fillRect(x + 1, y, 1, TILE);
        if (!right) ctx.fillRect(x + TILE - 2, y, 1, TILE);
        if (!up) ctx.fillRect(x + 1, y, TILE - 2, 1);
        if (!down) ctx.fillRect(x + 1, y + TILE - 1, TILE - 2, 1);
      }
    }
  }
}

/** The pad under a waiting weapon: a dark base with a light. */
export function drawPad(ctx: Ctx, x: number, y: number, frame: number): void {
  const l = Math.round(x) - 8;
  const t = Math.round(y) - 3;
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(l, t, 16, 3);
  ctx.fillStyle = '#343a40';
  ctx.fillRect(l + 1, t + 1, 14, 1);
  ctx.fillStyle = (frame >> 4) % 2 ? '#69db7c' : '#40c057';
  ctx.fillRect(l + 7, t, 2, 1);
}

/** The flag of a challenge. */
export function drawFlag(ctx: Ctx, x: number, y: number, frame: number): void {
  const px = Math.round(x);
  const py = Math.round(y);
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(px - 1, py - 30, 3, 30);
  ctx.fillStyle = '#ced4da';
  ctx.fillRect(px, py - 30, 1, 30);
  const wave = (frame >> 3) % 2;
  ctx.fillStyle = OUTLINE;
  ctx.fillRect(px + 1, py - 30 + wave, 13, 9);
  ctx.fillStyle = '#ffd43b';
  ctx.fillRect(px + 2, py - 29 + wave, 11, 7);
  ctx.fillStyle = '#e8590c';
  ctx.fillRect(px + 2, py - 26 + wave, 11, 1);
}

/** Draw a thing lying on the level (not held). */
export function drawLoose(ctx: Ctx, kind: string, x: number, y: number, spin: number, flip: boolean, bob: number): void {
  const img = spriteOf(kind);
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y - img.height / 2 + bob));
  if (spin) ctx.rotate(spin);
  if (flip) ctx.scale(-1, 1);
  ctx.drawImage(img, -Math.floor(img.width / 2), -Math.floor(img.height / 2));
  ctx.restore();
}

/** A whole level with no fighters: for the workshop, the lobby and the menus. */
export function drawLevelPreview(ctx: Ctx, def: LevelDef, frame: number, grid = false): void {
  const theme = themeOf(def.theme);
  drawBackdrop(ctx, theme);
  const tiles: number[] = [];
  const marks: { col: number; row: number; ch: string }[] = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const ch = def.rows[r]?.[c] ?? '.';
      tiles.push(ch === '#' ? Tile.Solid : ch === 'G' ? Tile.Glass : ch === '=' ? Tile.OneWay : Tile.Empty);
      if (!'.#G='.includes(ch)) marks.push({ col: c, row: r, ch });
    }
  }
  drawTiles(ctx, tiles, theme);
  for (const m of marks) {
    const x = m.col * TILE + TILE / 2;
    const y = TOP + (m.row + 1) * TILE;
    if (m.ch === 'S') {
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      ctx.fillRect(x - 7, y - 40, 14, 40);
      text(ctx, 'S', x, y - 20, 10, '#fff8e7');
    } else if (m.ch === '?') {
      drawPad(ctx, x, y, frame);
      text(ctx, '?', x, y - 10, 14, '#ffd43b');
    } else if (m.ch === 'F') {
      drawFlag(ctx, x, y, frame);
    } else if (WEAPONS[m.ch]) {
      const fixed = WEAPONS[m.ch].fixed;
      if (m.ch !== 'c' && !fixed) drawPad(ctx, x, y, frame);
      drawLoose(ctx, m.ch, x, y, 0, m.ch === 'x' && x > 320, m.ch === 'c' || fixed ? 0 : -4);
    }
  }
  if (grid) {
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    for (let c = 1; c < COLS; c++) ctx.fillRect(c * TILE, TOP, 1, ROWS * TILE);
    for (let r = 1; r < ROWS; r++) ctx.fillRect(0, TOP + r * TILE, 640, 1);
  }
}

/** The tile under a point of the screen, or null outside the level. */
export function cellAt(x: number, y: number): { col: number; row: number } | null {
  const col = Math.floor(x / TILE);
  const row = Math.floor((y - TOP) / TILE);
  if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return null;
  return { col, row };
}
