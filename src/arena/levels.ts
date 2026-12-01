// The arena levels: one screen each, on a grid of 16-pixel tiles. A level is
// plain text, so a friend can make one in the workshop and send it as a code.

import { ANY_WEAPON, WEAPONS } from './weapons';
import { COLS, ROWS, Tile, TILE, TOP, px, type LevelDef } from './types';

/** Every character a level may use. */
export const LEVEL_CHARS = '.#=GS?' + Object.keys(WEAPONS).join('') + 'F';
export const THEMES = ['junkyard', 'rooftop', 'towers'] as const;

/** Build a level from (row, column, text) pieces on an empty grid. */
export function buildLevel(name: string, theme: string, pieces: [number, number, string][]): LevelDef {
  const grid = Array.from({ length: ROWS }, () => '.'.repeat(COLS).split(''));
  for (const [row, col, s] of pieces) {
    for (let i = 0; i < s.length; i++) {
      if (row >= 0 && row < ROWS && col + i >= 0 && col + i < COLS) grid[row][col + i] = s[i];
    }
  }
  return { name, theme, rows: grid.map((r) => r.join('')) };
}

const fill = (ch: string, n: number): string => ch.repeat(n);

/** A solid block from (row, col) of `w` tiles by `h` tiles. */
function block(row: number, col: number, w: number, h: number, ch = '#'): [number, number, string][] {
  return Array.from({ length: h }, (_, i) => [row + i, col, fill(ch, w)] as [number, number, string]);
}

// Floors are at most four tiles apart, so one jump reaches the next floor up.
export const LEVELS: LevelDef[] = [
  buildLevel('JUNKYARD 01', 'junkyard', [
    [3, 3, fill('=', 10)],
    [3, 27, fill('=', 10)],
    [2, 6, 'n'],
    [2, 33, 'n'],
    [7, 14, fill('#', 12)],
    [6, 19, 'r'],
    [8, 14, 'G'],
    [9, 14, 'G'],
    [10, 14, 'G'],
    [10, 19, 's'],
    [11, 14, fill('#', 12)],
    [11, 3, fill('=', 7)],
    [11, 30, fill('=', 7)],
    [10, 6, 'a'],
    [10, 33, 'k'],
    [15, 5, fill('=', 9)],
    [15, 26, fill('=', 9)],
    [14, 11, 'b'],
    [14, 28, 'b'],
    [18, 21, 'h'],
    [18, 1, 'c'],
    [18, 4, 'S'],
    [18, 12, 'S'],
    [18, 30, 'S'],
    [18, 35, 'S'],
    ...block(19, 0, 16, 3),
    ...block(19, 20, 4, 3),
    ...block(19, 28, 12, 3),
  ]),
  buildLevel('SCRAP PIT 02', 'junkyard', [
    ...block(17, 0, 14, 5),
    ...block(17, 26, 14, 5),
    [13, 12, fill('=', 16)],
    [13, 2, fill('=', 6)],
    [13, 32, fill('=', 6)],
    [9, 3, fill('=', 9)],
    [9, 28, fill('=', 9)],
    [5, 13, fill('=', 14)],
    [4, 19, 'v'],
    [4, 15, 'j'],
    [12, 19, 'b'],
    [12, 22, 'c'],
    [8, 6, 'n'],
    [8, 33, 'n'],
    [12, 4, 'h'],
    [12, 35, 'd'],
    [16, 7, '?'],
    [16, 32, '?'],
    [16, 3, 'S'],
    [16, 11, 'S'],
    [16, 28, 'S'],
    [16, 36, 'S'],
  ]),
  buildLevel('ROOFTOP 03', 'rooftop', [
    [17, 2, fill('#', 16)],
    [17, 18, 'GGGG'],
    [17, 22, fill('#', 16)],
    ...block(18, 2, 16, 4),
    ...block(18, 22, 16, 4),
    ...block(15, 9, 3, 2),
    ...block(15, 28, 3, 2),
    [13, 4, fill('=', 8)],
    [13, 28, fill('=', 8)],
    [9, 15, fill('=', 10)],
    [5, 5, fill('=', 8)],
    [5, 27, fill('=', 8)],
    [12, 7, 'n'],
    [12, 32, 'n'],
    [8, 19, 's'],
    [4, 8, 'r'],
    [4, 31, 'h'],
    [16, 19, 'b'],
    [16, 35, 'c'],
    [16, 5, 'S'],
    [16, 15, 'S'],
    [16, 24, 'S'],
    [16, 34, 'S'],
  ]),
  buildLevel('SKYLIGHT 04', 'rooftop', [
    ...block(19, 0, 40, 3),
    [12, 0, fill('=', 3)],
    [12, 3, fill('#', 10)],
    [12, 13, fill('G', 14)],
    [12, 27, fill('#', 10)],
    [12, 37, fill('=', 3)],
    [16, 1, fill('=', 6)],
    [16, 33, fill('=', 6)],
    [8, 15, fill('=', 10)],
    [4, 8, fill('=', 7)],
    [4, 25, fill('=', 7)],
    [18, 19, 'k'],
    [15, 5, 'n'],
    [15, 34, 'n'],
    [11, 8, 'b'],
    [11, 31, 'b'],
    [7, 19, 'v'],
    [3, 11, 'r'],
    [3, 28, 'd'],
    [11, 20, 'c'],
    [11, 24, 'h'],
    [11, 3, 'S'],
    [11, 36, 'S'],
    [18, 11, 'S'],
    [18, 28, 'S'],
  ]),
  buildLevel('CRANE 05', 'junkyard', [
    ...block(8, 0, 6, 14),
    ...block(12, 6, 3, 10),
    ...block(17, 14, 26, 5),
    [13, 9, fill('=', 5)],
    [4, 6, fill('=', 25)],
    ...block(10, 20, 4, 2),
    [13, 26, fill('=', 8)],
    [3, 20, 'v'],
    [3, 12, 'r'],
    [3, 28, 'j'],
    [9, 21, 's'],
    [12, 31, 'n'],
    [16, 27, 'a'],
    [16, 17, 'b'],
    [7, 1, 'k'],
    [11, 6, '?'],
    [3, 24, 'h'],
    [16, 38, 'c'],
    [7, 3, 'S'],
    [11, 8, 'S'],
    [16, 22, 'S'],
    [16, 35, 'S'],
  ]),
  buildLevel('GREENHOUSE 06', 'towers', [
    ...block(18, 0, 40, 4),
    [11, 6, fill('G', 10)],
    ...block(12, 6, 1, 2, 'G'),
    ...block(12, 15, 1, 2, 'G'),
    [11, 24, fill('G', 10)],
    ...block(12, 24, 1, 2, 'G'),
    ...block(12, 33, 1, 2, 'G'),
    [14, 17, fill('=', 6)],
    [7, 4, fill('=', 11)],
    [7, 25, fill('=', 11)],
    [4, 17, fill('=', 6)],
    [17, 10, 's'],
    [17, 29, 'k'],
    [13, 19, '?'],
    [3, 19, 'b'],
    [6, 6, 'v'],
    [6, 33, 'r'],
    [10, 10, 'h'],
    [10, 29, 'j'],
    [17, 2, 'S'],
    [17, 37, 'S'],
    [6, 10, 'S'],
    [6, 29, 'S'],
  ]),
  buildLevel('TOWERS 07', 'towers', [
    ...block(9, 2, 7, 13),
    ...block(9, 31, 7, 13),
    [7, 8, 'G'],
    [8, 8, 'G'],
    [7, 31, 'G'],
    [8, 31, 'G'],
    [11, 9, '=='],
    [11, 29, '=='],
    [13, 9, fill('=', 22)],
    [9, 16, fill('=', 8)],
    [5, 16, fill('=', 8)],
    [17, 15, fill('=', 10)],
    [8, 6, 'n'],
    [8, 33, 'n'],
    [8, 19, 'h'],
    [12, 14, '?'],
    [12, 25, '?'],
    [4, 19, 'r'],
    [8, 17, 's'],
    [8, 22, 'n'],
    [16, 17, 'b'],
    [16, 22, 'l'],
    [12, 19, 'c'],
    [8, 3, 'S'],
    [8, 36, 'S'],
    [12, 11, 'S'],
    [12, 28, 'S'],
  ]),
  buildLevel('BRIDGES 08', 'towers', [
    ...block(14, 0, 4, 8),
    ...block(14, 36, 4, 8),
    [18, 6, fill('=', 28)],
    [14, 8, fill('=', 24)],
    [10, 4, fill('=', 32)],
    [6, 12, fill('=', 16)],
    [17, 19, 'b'],
    [13, 12, 'n'],
    [13, 27, 'a'],
    [5, 19, 'v'],
    [9, 19, 'l'],
    [5, 14, 'd'],
    [17, 9, 'c'],
    [17, 30, 'c'],
    [13, 1, 'S'],
    [13, 38, 'S'],
    [9, 7, 'S'],
    [9, 32, 'S'],
  ]),
];

export interface Pad {
  /** The middle of the tile, and the top of the floor under it, in units. */
  x: number;
  y: number;
  kind: string;
}

export interface ParsedLevel {
  tiles: number[];
  spawns: { x: number; y: number }[];
  pads: Pad[];
  flag: { x: number; y: number } | null;
}

/** Turn level text into tiles, start points and the things that wait on the level. */
export function parseLevel(def: LevelDef): ParsedLevel {
  const tiles = new Array<number>(COLS * ROWS).fill(Tile.Empty);
  const spawns: { x: number; y: number }[] = [];
  const pads: Pad[] = [];
  let flag: { x: number; y: number } | null = null;
  for (let r = 0; r < ROWS; r++) {
    const row = def.rows[r] ?? '';
    for (let col = 0; col < COLS; col++) {
      const ch = row[col] ?? '.';
      const i = r * COLS + col;
      const x = px(col * TILE + TILE / 2);
      const y = px(TOP + (r + 1) * TILE);
      if (ch === '#') tiles[i] = Tile.Solid;
      else if (ch === 'G') tiles[i] = Tile.Glass;
      else if (ch === '=') tiles[i] = Tile.OneWay;
      else if (ch === 'S') spawns.push({ x, y });
      else if (ch === 'F') flag = { x, y };
      else if (ch === '?' || WEAPONS[ch]) pads.push({ x, y, kind: ch });
    }
  }
  return { tiles, spawns, pads, flag };
}

/** Make a level safe to use: right size, known letters, a known look. */
export function cleanLevel(def: LevelDef): LevelDef {
  const name = String(def.name ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, '')
    .trim()
    .slice(0, 20) || 'MY LEVEL';
  const theme = (THEMES as readonly string[]).includes(def.theme) ? def.theme : 'junkyard';
  const rows: string[] = [];
  for (let r = 0; r < ROWS; r++) {
    const row = String(def.rows?.[r] ?? '');
    let clean = '';
    for (let c = 0; c < COLS; c++) {
      const ch = row[c] ?? '.';
      clean += LEVEL_CHARS.includes(ch) ? ch : '.';
    }
    rows.push(clean);
  }
  return { name, theme, rows };
}

// A level code: "FFL1:" + look + ":" + name + ":" + the tiles, with runs of
// the same character written as a count and the character ("12#").

/** Turn a level into a short code to send to a friend. */
export function levelToCode(def: LevelDef): string {
  const level = cleanLevel(def);
  const all = level.rows.join('');
  let out = '';
  for (let i = 0; i < all.length; ) {
    let j = i;
    while (j < all.length && all[j] === all[i]) j++;
    const n = j - i;
    out += (n > 1 ? String(n) : '') + all[i];
    i = j;
  }
  return `FFL1:${level.theme}:${level.name}:${out}`;
}

/** Read a level code. Returns null when it is not a level code. */
export function levelFromCode(code: string): LevelDef | null {
  const m = /^FFL1:([a-z]+):([A-Z0-9 ]{1,20}):(.+)$/.exec(code.trim());
  if (!m) return null;
  let all = '';
  const body = m[3];
  for (let i = 0; i < body.length; ) {
    let j = i;
    while (j < body.length && body[j] >= '0' && body[j] <= '9') j++;
    const n = j > i ? Number(body.slice(i, j)) : 1;
    const ch = body[j];
    if (ch === undefined || !LEVEL_CHARS.includes(ch) || n < 1 || n > COLS * ROWS) return null;
    all += ch.repeat(n);
    if (all.length > COLS * ROWS) return null;
    i = j + 1;
  }
  if (all.length !== COLS * ROWS) return null;
  const rows = Array.from({ length: ROWS }, (_, r) => all.slice(r * COLS, (r + 1) * COLS));
  return cleanLevel({ name: m[2], theme: m[1], rows });
}

/** An empty level with a floor and four start points, to start a new one in the workshop. */
export function emptyLevel(): LevelDef {
  return buildLevel('MY LEVEL', 'junkyard', [
    ...block(19, 0, 40, 3),
    [18, 4, 'S'],
    [18, 14, 'S'],
    [18, 25, 'S'],
    [18, 35, 'S'],
    [18, 9, 'n'],
    [18, 30, 'n'],
  ]);
}

/** What a "?" pad can turn into. */
export { ANY_WEAPON };
