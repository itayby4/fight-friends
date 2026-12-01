// The jump map of a level: every place where a fighter can stand, and the
// moves between them (walk, fall off an edge, drop through a thin platform,
// jump up and across). The level check uses it to count steps, and the
// computer fighters use it to find their way.
//
// The map is made from the tiles only, so it is the same on every computer.
// Broken glass changes the tiles, and then a new map is made.

import { COLS, ROWS, Tile } from './types';

/** The most tiles a jump goes up, and across. */
export const JUMP_UP = 4;
export const JUMP_ACROSS = 5;

export const Move = { Walk: 0, Fall: 1, Drop: 2, Jump: 3 } as const;

export interface NavEdge {
  /** The standing place it goes to (row * COLS + col). */
  to: number;
  /** In half steps: a step across is 2, a step up 4, a step down 1. */
  cost: number;
  kind: number;
}

export interface Nav {
  /** 1 where a fighter can stand (at least crouching), by row * COLS + col. */
  stand: Uint8Array;
  edges: NavEdge[][];
  /** The same moves, listed by where they end. */
  back: { from: number; cost: number; kind: number }[][];
  /** For each goal asked for: the next place and move on the way there, from every place. */
  routes: Map<number, { next: Int16Array; kind: Int8Array }>;
}

function blocks(t: number): boolean {
  return t === Tile.Solid || t === Tile.Glass;
}

const cache = new Map<number, { tiles: number[]; nav: Nav }[]>();
let cached = 0;

/** A quick fingerprint of the tiles. */
function tilesHash(tiles: readonly number[]): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < tiles.length; i++) h = Math.imul(h ^ tiles[i], 0x01000193);
  return h >>> 0;
}

function sameTiles(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The jump map of some tiles. Made once and kept. */
export function navOf(tiles: readonly number[]): Nav {
  const key = tilesHash(tiles);
  const list = cache.get(key) ?? [];
  for (const entry of list) if (sameTiles(entry.tiles, tiles)) return entry.nav;
  const nav = buildNav(tiles);
  if (cached > 32) {
    cache.clear();
    cached = 0;
  }
  list.push({ tiles: tiles.slice(), nav });
  cache.set(key, list);
  cached++;
  return nav;
}

function buildNav(tiles: readonly number[]): Nav {
  const at = (col: number, row: number): number => {
    if (col < 0 || col >= COLS) return Tile.Solid;
    if (row < 0 || row >= ROWS) return Tile.Empty;
    return tiles[row * COLS + col];
  };
  const canStand = (col: number, row: number): boolean => {
    if (col < 0 || col >= COLS || row < 0 || row >= ROWS - 1) return false;
    if (blocks(at(col, row)) || blocks(at(col, row - 1))) return false;
    const floor = at(col, row + 1);
    return floor === Tile.Solid || floor === Tile.Glass || floor === Tile.OneWay;
  };
  const landing = (col: number, row: number): number => {
    for (let r = row; r < ROWS - 1; r++) {
      if (blocks(at(col, r))) return -1;
      if (canStand(col, r)) return r;
    }
    return -1;
  };
  const stand = new Uint8Array(COLS * ROWS);
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) if (canStand(c, r)) stand[r * COLS + c] = 1;
  const edges: NavEdge[][] = Array.from({ length: COLS * ROWS }, () => []);
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      if (!stand[row * COLS + col]) continue;
      const list = edges[row * COLS + col];
      const add = (c: number, r: number, cost: number, kind: number) => {
        const to = r * COLS + c;
        const old = list.find((e) => e.to === to);
        if (old) {
          if (old.cost > cost) {
            old.cost = cost;
            old.kind = kind;
          }
        } else list.push({ to, cost, kind });
      };
      for (const dir of [-1, 1]) {
        const c = col + dir;
        if (canStand(c, row)) add(c, row, 2, Move.Walk);
        else if (!blocks(at(c, row)) && !blocks(at(c, row - 1))) {
          const r = landing(c, row);
          if (r > row) add(c, r, 2 + (r - row), Move.Fall);
        }
      }
      if (at(col, row + 1) === Tile.OneWay) {
        const r = landing(col, row + 2);
        if (r > row) add(col, r, 1 + (r - row), Move.Drop);
      }
      // Jump: straight up through free tiles (thin platforms let a fighter
      // through from below), then across at the top.
      for (let up = 0; up <= JUMP_UP; up++) {
        const top = row - up - 1;
        let clear = true;
        for (let r = row - 1; r >= top - 1; r--) if (blocks(at(col, r))) clear = false;
        if (!clear) break;
        if (up > 0 && canStand(col, row - up) && at(col, row - up + 1) === Tile.OneWay) {
          add(col, row - up, 4 * up, Move.Jump);
        }
        for (const dir of [-1, 1]) {
          for (let across = 1; across <= JUMP_ACROSS; across++) {
            const c = col + dir * across;
            if (blocks(at(c, top)) || blocks(at(c, top - 1))) break;
            const r = landing(c, row - up);
            if (r >= 0) add(c, r, 2 * across + 4 * up + Math.max(0, r - (row - up)), Move.Jump);
          }
        }
      }
    }
  }
  const back: Nav['back'] = Array.from({ length: COLS * ROWS }, () => []);
  edges.forEach((list, from) => {
    for (const e of list) back[e.to].push({ from, cost: e.cost, kind: e.kind });
  });
  return { stand, edges, back, routes: new Map() };
}

/** A small heap of [cost, order, cell], so the search is quick and always gives the same answer. */
class Heap {
  private items: [number, number, number][] = [];
  private order = 0;
  get size(): number {
    return this.items.length;
  }
  push(cost: number, cell: number): void {
    const a = this.items;
    a.push([cost, this.order++, cell]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (less(a[p], a[i])) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): [number, number, number] {
    const a = this.items;
    const top = a[0];
    const last = a.pop()!;
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && less(a[l], a[m])) m = l;
        if (r < a.length && less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

function less(a: [number, number, number], b: [number, number, number]): boolean {
  return a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
}

/** The cost from one standing place to every place it can reach, in half steps. */
export function costsFrom(nav: Nav, from: number): Map<number, number> {
  const best = new Map<number, number>([[from, 0]]);
  const heap = new Heap();
  heap.push(0, from);
  while (heap.size > 0) {
    const [cost, , cell] = heap.pop();
    if ((best.get(cell) ?? Infinity) < cost) continue;
    for (const e of nav.edges[cell]) {
      const next = cost + e.cost;
      const old = best.get(e.to);
      if (old !== undefined && old <= next) continue;
      best.set(e.to, next);
      heap.push(next, e.to);
    }
  }
  return best;
}

/**
 * The next place and move on the cheapest way from every standing place to
 * one goal. Worked out once per goal and kept with the map.
 */
export function routeTo(nav: Nav, goal: number): { next: Int16Array; kind: Int8Array } {
  const known = nav.routes.get(goal);
  if (known) return known;
  const next = new Int16Array(COLS * ROWS).fill(-1);
  const kind = new Int8Array(COLS * ROWS).fill(-1);
  const best = new Map<number, number>([[goal, 0]]);
  const heap = new Heap();
  heap.push(0, goal);
  while (heap.size > 0) {
    const [cost, , cell] = heap.pop();
    if ((best.get(cell) ?? Infinity) < cost) continue;
    for (const e of nav.back[cell]) {
      const total = cost + e.cost;
      const old = best.get(e.from);
      if (old !== undefined && old <= total) continue;
      best.set(e.from, total);
      next[e.from] = cell;
      kind[e.from] = e.kind;
      heap.push(total, e.from);
    }
  }
  const route = { next, kind };
  if (nav.routes.size > 400) nav.routes.clear();
  nav.routes.set(goal, route);
  return route;
}

/** The first move on the cheapest way from one standing place to another, or null when there is none. */
export function firstMove(nav: Nav, from: number, to: number): NavEdge | null {
  if (from === to || !nav.stand[from] || !nav.stand[to]) return null;
  const route = routeTo(nav, to);
  const step = route.next[from];
  if (step < 0) return null;
  return nav.edges[from].find((e) => e.to === step && e.kind === route.kind[from]) ?? { to: step, cost: 0, kind: route.kind[from] };
}
