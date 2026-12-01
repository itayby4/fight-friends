// Makes a fair character from a rough draft.
//
// When a player sends a photo, a model looks at it and writes a draft of the
// fighter: stats, moves, a special and a super name. A model does not know
// the budgets well, and its answer can be wrong in any way. This file takes
// any draft and always gives back a character that the fairness check
// accepts. It keeps as much of the draft as the rules allow, and it says
// what it had to change.
//
// The steps:
//   1. Read every value. A wrong or missing value gets a safe one.
//   2. Scale the stats to exactly 100 points.
//   3. Make moves cheaper until they fit the budgets: slower first, then
//      weaker, so a move keeps its identity as long as it can.
//   4. Run the real fairness check. If the combo finder still refuses the
//      character, calm the moves down, and as a last step use the moves of
//      the template, which are known to be fair.
//
// The fairness check stays the only referee: this file never changes a rule.

import templateJson from '../../characters/template.json';
import { EXTRA_BUDGET, formatCost, MOVE_BUDGET, MOVE_CAP, moveCost, specialCost } from '../balance/cost';
import { validateCharacter, type CharacterReport } from '../balance/validate';
import {
  ATTACK_STYLES,
  BUDGET,
  EXTRA_MOVE_NAMES,
  FORMAT,
  LOOK_OPTIONS,
  MOVE_NAMES,
  STAT_MAX,
  STAT_NAMES,
  type AnyMoveName,
  type AttackStyle,
  type ExtraMoveName,
  type LookPart,
  type MoveName,
  type MoveSpec,
  type SpecialSpec,
  type Stats,
} from '../sim/character';

type Obj = Record<string, unknown>;

export interface FitResult {
  /** The character file. It always passes the fairness check. */
  raw: Obj;
  /** The report of the fairness check for `raw`. `report.ok` is always true. */
  report: CharacterReport;
  /** What was changed, in plain words, for the player. Empty when the draft was fair. */
  changes: string[];
}

const TEMPLATE = templateJson as unknown as {
  colors: { body: string; trim: string };
  stats: Stats;
  moves: Record<MoveName, MoveSpec>;
  special: SpecialSpec;
};

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A whole number inside a range. Text that holds a number is read too. */
function num(value: unknown, min: number, max: number, fallback: number): number {
  let n: number;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && value.trim() !== '') n = Number(value);
  else return fallback;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/** Plain text of a limited length, with no control characters. */
function cleanText(value: unknown, maxLength: number, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength).trim();
  return text.length > 0 ? text : fallback;
}

/**
 * The arena shout word, in the form that loadCharacter accepts: capitals,
 * numbers, spaces and ! ? . ' -, at most 12 characters. Null when nothing is
 * left: the game then makes one from the name.
 */
export function cleanShout(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const shout = value
    .toUpperCase()
    .replace(/[^A-Z0-9 !?.'-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12)
    .trim();
  return shout.length > 0 ? shout : null;
}

function cleanColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : fallback;
}

function readAngle(value: unknown, fallback: [number, number]): [number, number] {
  if (!Array.isArray(value) || value.length !== 2) return [...fallback];
  const forward = num(value[0], -100, 100, fallback[0]);
  const up = num(value[1], -100, 100, fallback[1]);
  return forward === 0 && up === 0 ? [...fallback] : [forward, up];
}

/** Read one normal attack. Every value that is wrong or missing comes from `base`. */
function readMove(value: unknown, base: MoveSpec): MoveSpec {
  const o = isObj(value) ? value : {};
  const box = isObj(o.hitbox) ? o.hitbox : {};
  const move: MoveSpec = {
    damage: num(o.damage, 1, 30, base.damage),
    knockback: num(o.knockback, 0, 80, base.knockback),
    growth: num(o.growth, 0, 150, base.growth),
    angle: readAngle(o.angle, base.angle),
    hitbox: {
      x: num(box.x, -40, 36, base.hitbox.x),
      y: num(box.y, -10, 80, base.hitbox.y),
      w: num(box.w, 4, 80, base.hitbox.w),
      h: num(box.h, 4, 80, base.hitbox.h),
    },
    startup: num(o.startup, 1, 40, base.startup),
    active: num(o.active, 1, 20, base.active),
    recovery: num(o.recovery, 1, 60, base.recovery),
  };
  if (typeof o.style === 'string' && (ATTACK_STYLES as readonly string[]).includes(o.style)) {
    move.style = o.style as AttackStyle;
  }
  return move;
}

/** The special of the template, changed to another kind with ordinary numbers. */
function baseSpecial(template: SpecialSpec['template']): SpecialSpec {
  const dash = TEMPLATE.special as MoveSpec & { speed: number };
  if (template === 'dash') return { ...structuredClone(dash), template: 'dash', speed: 45 };
  if (template === 'leap') {
    return {
      damage: 7, knockback: 26, growth: 36, angle: [20, 100],
      hitbox: { x: 4, y: 30, w: 24, h: 34 },
      startup: 6, active: 10, recovery: 20,
      template: 'leap', speed: 50,
    };
  }
  return {
    damage: 6, knockback: 20, growth: 26, angle: [80, 40],
    hitbox: { x: 0, y: 0, w: 0, h: 0 },
    startup: 12, active: 1, recovery: 20,
    template: 'projectile', speed: 40, size: 10, life: 60,
  };
}

function readSpecial(value: unknown): SpecialSpec {
  const o = isObj(value) ? value : {};
  const template: SpecialSpec['template'] =
    o.template === 'leap' || o.template === 'projectile' || o.template === 'dash' ? o.template : 'dash';
  const base = baseSpecial(template);
  const move = readMove(o, base);
  delete move.style;
  if (base.template === 'projectile') {
    return {
      ...move,
      hitbox: { x: 0, y: 0, w: 0, h: 0 },
      active: 1,
      template: 'projectile',
      speed: num(o.speed, 10, 90, base.speed),
      size: num(o.size, 4, 24, base.size),
      life: num(o.life, 10, 120, base.life),
    };
  }
  return { ...move, template: base.template, speed: num(o.speed, 10, 90, base.speed) };
}

/**
 * Scale the stats to exactly the budget. The shape of the draft stays: the
 * best stat stays the best, and a weakness stays a weakness.
 */
export function fitStats(value: unknown): Stats {
  const o = isObj(value) ? value : {};
  const wish = {} as Stats;
  let sum = 0;
  for (const name of STAT_NAMES) {
    wish[name] = num(o[name], 0, 1000, 0);
    sum += wish[name];
  }
  if (sum === 0) return { ...TEMPLATE.stats };

  const stats = {} as Stats;
  const exact = {} as Record<string, number>;
  let spent = 0;
  for (const name of STAT_NAMES) {
    exact[name] = Math.min(STAT_MAX[name], (wish[name] * BUDGET) / sum);
    stats[name] = Math.floor(exact[name]);
    spent += stats[name];
  }
  // Hand out the points that rounding and the caps left over, one at a time,
  // each to the stat that is furthest below what the draft wanted.
  while (spent < BUDGET) {
    let best: (typeof STAT_NAMES)[number] | null = null;
    let bestGap = -Infinity;
    for (const name of STAT_NAMES) {
      if (stats[name] >= STAT_MAX[name]) continue;
      // A stat at its cap wanted more than it can hold: spread that over the
      // others in proportion to what they asked for.
      const gap = exact[name] - stats[name] + wish[name] / (sum * 1000);
      if (gap > bestGap) {
        bestGap = gap;
        best = name;
      }
    }
    if (!best) break;
    stats[best] += 1;
    exact[best] = Math.max(exact[best], stats[best]);
    spent += 1;
  }
  return stats;
}

type AnySpec = MoveSpec | SpecialSpec;
type Step = (m: AnySpec, original: AnySpec) => boolean;

function isSpecial(m: AnySpec): m is SpecialSpec {
  return 'template' in m;
}

/** Steps that make a move slower. They change how it feels the least. */
const SLOWER: Step[] = [
  (m, o) => {
    if (m.startup >= 40 || m.startup >= o.startup + 3) return false;
    m.startup += 1;
    return true;
  },
  (m, o) => {
    // A normal attack is credited for at most 20 ticks of recovery (see
    // cost.ts), so more than that would only hurt the player.
    const limit = isSpecial(m) ? Math.min(60, o.recovery + 8) : Math.max(o.recovery, 20);
    if (m.recovery >= limit) return false;
    m.recovery = Math.min(limit, m.recovery + 2);
    return true;
  },
];

/** Steps that make a move weaker or smaller. Used when slower is not enough. */
const WEAKER: Step[] = [
  (m) => {
    if (m.damage <= 1) return false;
    m.damage -= 1;
    return true;
  },
  (m) => {
    if (m.growth <= 0) return false;
    m.growth = Math.max(0, m.growth - 4);
    return true;
  },
  (m) => {
    if (m.knockback <= 0) return false;
    m.knockback = Math.max(0, m.knockback - 2);
    return true;
  },
  (m) => {
    if (isSpecial(m) && m.template === 'projectile') {
      if (m.size <= 4) return false;
      m.size -= 1;
      return true;
    }
    if (m.hitbox.w <= 8 && m.hitbox.h <= 8) return false;
    m.hitbox.w = Math.max(8, m.hitbox.w - 2);
    m.hitbox.h = Math.max(8, m.hitbox.h - 2);
    return true;
  },
  (m) => {
    if (!isSpecial(m) || m.speed <= 10) return false;
    m.speed = Math.max(10, m.speed - 3);
    return true;
  },
  (m) => {
    if (!isSpecial(m) || m.template !== 'projectile' || m.life <= 10) return false;
    m.life = Math.max(10, m.life - 5);
    return true;
  },
  (m) => {
    if (m.active <= 1 || (isSpecial(m) && m.template === 'projectile')) return false;
    m.active -= 1;
    return true;
  },
];

function costOf(m: AnySpec): number {
  return isSpecial(m) ? specialCost(m) : moveCost(m);
}

/**
 * Make one move cheaper until it costs at most `target`. Returns false when
 * the move cannot get any cheaper.
 */
function cheapen(m: AnySpec, original: AnySpec, target: number): boolean {
  let turn = 0;
  for (let guard = 0; guard < 4000 && costOf(m) > target; guard++) {
    let changed = false;
    for (let i = 0; i < SLOWER.length && !changed; i++) {
      changed = SLOWER[(turn + i) % SLOWER.length](m, original);
    }
    for (let i = 0; i < WEAKER.length && !changed; i++) {
      changed = WEAKER[(turn + i) % WEAKER.length](m, original);
    }
    if (!changed) return false;
    turn += 1;
  }
  return costOf(m) <= target;
}

/** Bring a group of moves under the cap for one move and the budget for the group. */
function fitGroup(moves: AnySpec[], originals: AnySpec[], budget: number): void {
  for (let i = 0; i < moves.length; i++) cheapen(moves[i], originals[i], MOVE_CAP);
  for (let guard = 0; guard < 4000; guard++) {
    const costs = moves.map(costOf);
    const total = costs.reduce((a, b) => a + b, 0);
    if (total <= budget) return;
    // Take a little off the most expensive move that can still go down, so
    // the cut is spread over the big moves and the small ones stay as drawn.
    const order = costs.map((_, i) => i).sort((a, b) => costs[b] - costs[a]);
    let cut = false;
    for (const i of order) {
      const step = Math.max(5, Math.min(total - budget, 15));
      const before = costs[i];
      cheapen(moves[i], originals[i], Math.max(0, before - step));
      if (costOf(moves[i]) < before) {
        cut = true;
        break;
      }
    }
    if (!cut) return;
  }
}

interface Parts {
  name: string;
  author: string;
  colors: { body: string; trim: string };
  look: Partial<Record<LookPart, string>>;
  stats: Stats;
  superName: string | null;
  shout: string | null;
  moves: Record<MoveName, MoveSpec>;
  extra: Partial<Record<ExtraMoveName, MoveSpec>>;
  special: SpecialSpec;
}

function toRawFile(p: Parts): Obj {
  const raw: Obj = {
    format: FORMAT,
    name: p.name,
    author: p.author,
    colors: { ...p.colors },
    look: { ...p.look },
    stats: { ...p.stats },
    moves: { ...structuredClone(p.moves), ...structuredClone(p.extra) },
    special: structuredClone(p.special),
  };
  if (p.superName) raw.super = { name: p.superName };
  if (p.shout) raw.shout = p.shout;
  return raw;
}

function allMoves(p: Parts): { name: AnyMoveName; move: MoveSpec }[] {
  const list: { name: AnyMoveName; move: MoveSpec }[] = MOVE_NAMES.map((name) => ({ name, move: p.moves[name] }));
  for (const name of EXTRA_MOVE_NAMES) {
    const move = p.extra[name];
    if (move) list.push({ name, move });
  }
  return list;
}

/**
 * Turn any draft into a character that passes the fairness check.
 *
 * `draft` can be anything: the answer of a model, a file from a friend, or
 * nothing at all. The result is always playable.
 */
export function fitCharacter(draft: unknown, fallbackName = 'New Fighter', fallbackAuthor = 'A friend'): FitResult {
  const d = isObj(draft) ? draft : {};
  const changes: string[] = [];

  // 1. Read every value.
  const lookIn = isObj(d.look) ? d.look : {};
  const look: Partial<Record<LookPart, string>> = {};
  for (const part of Object.keys(LOOK_OPTIONS) as LookPart[]) {
    const value = lookIn[part];
    const options: readonly string[] = LOOK_OPTIONS[part];
    // A part that is left out is picked from the name by the game.
    if (typeof value === 'string' && options.includes(value)) look[part] = value;
  }
  const colorsIn = isObj(d.colors) ? d.colors : {};
  const movesIn = isObj(d.moves) ? d.moves : {};
  const superIn = isObj(d.super) ? d.super : {};

  const parts: Parts = {
    name: cleanText(d.name, 24, fallbackName),
    author: cleanText(d.author, 40, fallbackAuthor),
    colors: {
      body: cleanColor(colorsIn.body, TEMPLATE.colors.body),
      trim: cleanColor(colorsIn.trim, TEMPLATE.colors.trim),
    },
    look,
    stats: fitStats(d.stats),
    superName: typeof superIn.name === 'string' ? cleanText(superIn.name, 20, '') || null : null,
    shout: cleanShout(d.shout),
    moves: {} as Record<MoveName, MoveSpec>,
    extra: {},
    special: readSpecial(d.special),
  };
  for (const name of MOVE_NAMES) {
    if (!isObj(movesIn[name])) changes.push(`The ${name} attack was missing, so it got an ordinary one.`);
    parts.moves[name] = readMove(movesIn[name], TEMPLATE.moves[name]);
  }
  const borrows: Record<ExtraMoveName, MoveName> = { down: 'neutral', dash: 'side', airUp: 'up', airDown: 'air' };
  for (const name of EXTRA_MOVE_NAMES) {
    // An extra attack that is left out borrows a main attack for free.
    if (isObj(movesIn[name])) parts.extra[name] = readMove(movesIn[name], TEMPLATE.moves[borrows[name]]);
  }

  // 2. The stats.
  const wished = isObj(d.stats) ? STAT_NAMES.reduce((sum, name) => sum + num((d.stats as Obj)[name], 0, 1000, 0), 0) : 0;
  if (wished !== BUDGET) {
    changes.push(
      wished === 0
        ? 'The stats were missing, so the fighter got balanced ones.'
        : `The stats added up to ${wished} points, so they were scaled to ${BUDGET}.`,
    );
  }

  // 3. The move budgets.
  const note = (label: string, before: number, after: number): void => {
    if (after < before) {
      changes.push(`The ${label} was too strong for its speed (${formatCost(before)} points), so it is now ${formatCost(after)}.`);
    }
  };
  const main: AnySpec[] = [...MOVE_NAMES.map((name) => parts.moves[name]), parts.special];
  const mainLabels = [...MOVE_NAMES.map((name) => `${name} attack`), 'special'];
  const mainBefore = main.map(costOf);
  fitGroup(main, structuredClone(main), MOVE_BUDGET);
  main.forEach((m, i) => note(mainLabels[i], mainBefore[i], costOf(m)));

  const extraNames = EXTRA_MOVE_NAMES.filter((name) => parts.extra[name]);
  const extra: AnySpec[] = extraNames.map((name) => parts.extra[name]!);
  const extraBefore = extra.map(costOf);
  fitGroup(extra, structuredClone(extra), EXTRA_BUDGET);
  extra.forEach((m, i) => note(`${extraNames[i]} attack`, extraBefore[i], costOf(m)));

  // 4. The real check, with the combo finder.
  let report = validateCharacter(toRawFile(parts));
  for (let round = 0; round < 6 && !report.ok; round++) {
    if (round === 0) changes.push('The attacks linked into a combo that was too strong, so they were calmed down.');
    for (const { move } of allMoves(parts)) {
      // Combos come from quick, light hits that leave the victim close.
      // Fewer points of damage and a longer ending break them up.
      if (move.damage > 2) move.damage -= 1;
      if (move.startup + move.active + move.recovery < 24) move.recovery = Math.min(60, move.recovery + 2);
    }
    report = validateCharacter(toRawFile(parts));
  }
  if (!report.ok) {
    // Keep the look, the stats and the styles; take moves that are known to be fair.
    changes.push('The attacks could not be made fair, so the fighter got the ordinary attacks.');
    for (const name of MOVE_NAMES) {
      const style = parts.moves[name].style;
      parts.moves[name] = { ...structuredClone(TEMPLATE.moves[name]), ...(style ? { style } : {}) };
    }
    parts.extra = {};
    parts.special = baseSpecial('dash');
    report = validateCharacter(toRawFile(parts));
  }
  if (!report.ok) {
    changes.push('The fighter got balanced stats.');
    parts.stats = { ...TEMPLATE.stats };
    report = validateCharacter(toRawFile(parts));
  }
  if (!report.ok) {
    // The template itself is checked by the tests, so this cannot happen
    // unless a rule change broke the template.
    throw new Error(`The template character is not fair: ${report.errors.join('; ')}`);
  }
  return { raw: toRawFile(parts), report, changes };
}
