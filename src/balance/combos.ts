// The combo finder. It searches for "true combos": chains of hits where the
// victim never gets a chance to act in between. A character is unfair if one
// of its combos never ends, or takes off too much damage in one go.
//
// The search plays the real fight simulation, so it finds what a player
// could really do, attack chains included. It tries a fixed list of simple
// follow-ups after every hit, so it can miss a very precise combo. It is a
// strong check, not proof.

import { loadCharacter, type CharacterDef } from '../sim/character';
import { fromPx } from '../sim/fixed';
import { Btn } from '../sim/input';
import { cloneState, createState, hashState, METER_MAX, step, type MatchConfig } from '../sim/sim';
import type { StageDef } from '../sim/stage';
import { Action, type SimState } from '../sim/types';

/** A combo with this many hits is treated as one that may never end. */
export const COMBO_MAX_HITS = 9;
/** Most damage one combo may do, in tenths of a percent. */
export const COMBO_DAMAGE_LIMIT = 600;
/**
 * Most damage one combo may do when it ends in the super, in tenths of a
 * percent. The super is the same for everyone, so this mostly checks how a
 * character leads into it.
 */
export const COMBO_SUPER_LIMIT = 750;
/** How many follow-ups to try per search before giving up. */
const SEARCH_BUDGET = 3000;
/** Longest wait for a follow-up to land, in ticks. */
const FOLLOW_UP_TICKS = 110;

/** A huge flat floor, so the stage edge never cuts a combo short. */
const LAB: StageDef = {
  name: 'Combo Lab',
  solids: [{ left: fromPx(-4000), right: fromPx(4000), top: fromPx(300), bottom: fromPx(400) }],
  platforms: [],
  blast: { left: fromPx(-3900), right: fromPx(3900), top: fromPx(-3000), bottom: fromPx(600) },
  spawns: [
    { x: fromPx(0), y: fromPx(300) },
    { x: fromPx(26), y: fromPx(300) },
  ],
  respawnY: fromPx(0),
};

/** A plain punching bag of a given weight. Its own moves do not matter. */
function makeDummy(name: string, weight: number): CharacterDef {
  const move = {
    damage: 1,
    knockback: 1,
    growth: 0,
    angle: [1, 0],
    hitbox: { x: 10, y: 20, w: 4, h: 4 },
    startup: 5,
    active: 1,
    recovery: 5,
  };
  return loadCharacter({
    format: 1,
    name,
    author: 'Combo Lab',
    colors: { body: '#888888', trim: '#cccccc' },
    stats: { speed: 10, power: 10, weight, jump: 10, reach: 10, size: 14 },
    moves: { neutral: move, side: move, up: move, air: move },
    special: { ...move, template: 'dash', speed: 10 },
  });
}

const DUMMIES = [makeDummy('light', 6), makeDummy('medium', 18), makeDummy('heavy', 30)];
/** Victim damage at the start of the combo, in tenths of a percent. */
const START_DAMAGE = [0, 400, 800];

type MoveName = 'neutral' | 'side' | 'up' | 'down' | 'air' | 'airUp' | 'airDown' | 'special' | 'grab' | 'super';

interface Option {
  label: string;
  /** Jump first, then attack in the air. */
  jump: boolean;
  /** Ticks to move toward the victim before attacking. */
  wait: number;
  move: MoveName;
  /** Cancel the attack that just hit (an attack chain) instead of waiting for it to end. */
  chain?: boolean;
}

function options(withSuper: boolean): Option[] {
  const list: Option[] = [];
  const ground: MoveName[] = ['neutral', 'side', 'up', 'down', 'special'];
  if (withSuper) ground.push('super');
  for (const move of ground) {
    list.push({ label: `cancel into ${move}`, jump: false, wait: 0, move, chain: true });
  }
  for (const move of ['air', 'airUp', 'airDown'] as const) {
    list.push({ label: `cancel into ${move}`, jump: false, wait: 0, move, chain: true });
  }
  for (const move of ground) {
    // A long walk reaches full speed, so "side" after it is a dash attack.
    for (const wait of [0, 3, 6, 10, 16]) {
      list.push({ label: wait ? `walk ${wait}, ${move}` : move, jump: false, wait, move });
    }
  }
  for (const wait of [0, 3, 6]) {
    list.push({ label: wait ? `walk ${wait}, grab` : 'grab', jump: false, wait, move: 'grab' });
  }
  const air: MoveName[] = ['air', 'airUp', 'airDown', 'special'];
  if (withSuper) air.push('super');
  for (const move of air) {
    for (const wait of [1, 4, 8, 12]) {
      list.push({ label: `jump, wait ${wait}, ${move}`, jump: true, wait, move });
    }
  }
  return list;
}

const OPTIONS = options(false);
const OPTIONS_WITH_SUPER = options(true);

function attackButtons(move: MoveName, toward: number): number {
  switch (move) {
    case 'neutral':
      return Btn.Attack;
    case 'side':
    case 'air':
      return toward | Btn.Attack;
    case 'up':
    case 'airUp':
      return Btn.Up | Btn.Attack;
    case 'down':
    case 'airDown':
      return Btn.Down | Btn.Attack;
    case 'special':
      return toward | Btn.Special;
    case 'grab':
      return Btn.Shield | Btn.Attack;
    case 'super':
      return toward | Btn.Attack | Btn.Special;
  }
}

/**
 * Try one follow-up. Returns the state right after it hits, or null if it
 * missed or the victim got free first. While the last attack is still
 * going and hit, a follow-up with no walk or jump is tried as an attack
 * chain: it cancels the ending of that attack.
 * @param opening true for the first hit, when the victim is still standing
 */
function tryOption(base: SimState, opt: Option, cfg: MatchConfig, opening: boolean): SimState | null {
  const s = cloneState(base);
  const a = s.fighters[0];
  const v = s.fighters[1];
  const comboBefore = v.combo;
  let jumped = !opt.jump;
  let waited = 0;
  let attacked = false;

  for (let t = 0; t < FOLLOW_UP_TICKS; t++) {
    const toward = v.x >= a.x ? Btn.Right : Btn.Left;
    let input = 0;
    const frozen = s.hitstop > 0 || s.superFreeze > 0;
    if (opt.chain && !attacked) {
      // A chain only works while the last attack is still going and hit.
      if (a.action !== Action.Attack || !a.connected) return null;
      // Pressed while the hit is out (or frozen): the game keeps the press
      // until the chain opens.
      input = attackButtons(opt.move, toward);
      attacked = true;
    } else if (opt.chain) {
      // The cancel did not happen, or its attack finished without hitting.
      if (a.action === Action.Free) return null;
      input = 0;
    } else if (!frozen) {
      if (a.action === Action.Free) {
        if (attacked) return null; // The attack finished without hitting.
        if (!jumped) {
          // Already in the air? Then use the air jump only if there is one.
          input = toward | Btn.Jump;
          jumped = true;
        } else if (waited < opt.wait) {
          input = toward;
          waited++;
        } else {
          input = attackButtons(opt.move, toward);
          attacked = true;
        }
      } else if (a.action === Action.Attack) {
        input = toward;
      } else if (a.action === Action.Shield) {
        // The grab button also holds shield for a tick; let go of it.
        input = 0;
      }
    }
    step(s, [input, 0], cfg);
    if (v.combo > comboBefore) return s;
    if (v.action === Action.Dead || a.action === Action.Dead) return null;
    if (!opening && s.hitstop === 0 && s.superFreeze === 0 && v.action !== Action.Hitstun) return null;
  }
  return null;
}

export interface Combo {
  hits: number;
  /** Damage dealt by the combo, in tenths of a percent. */
  damage: number;
  /** The follow-ups used, in order. */
  route: string[];
  /** Which punching bag it works on, and its damage at the start. */
  victim: string;
  startDamage: number;
}

interface Search {
  cfg: MatchConfig;
  options: Option[];
  budget: number;
  startDamage: number;
  strongest: Combo;
  longest: Combo;
  /** Positions already explored, so the same one is never searched twice. */
  seen: Set<number>;
}

function explore(search: Search, s: SimState, route: string[]): void {
  const dealt = s.fighters[1].damage - search.startDamage;
  const found = { hits: route.length, damage: dealt, route: [...route] };
  if (dealt > search.strongest.damage) search.strongest = { ...search.strongest, ...found };
  if (route.length > search.longest.hits) search.longest = { ...search.longest, ...found };
  if (route.length >= COMBO_MAX_HITS) return;
  const key = hashState(s);
  if (route.length > 0) {
    if (search.seen.has(key)) return;
    search.seen.add(key);
  }
  if (route.length > 0) {
    // Deeper down: follow each hit that lands at once (depth first), so long
    // combos are found quickly. The follow-up that just worked is tried
    // first, so a move that repeats itself is found at once.
    const last = route[route.length - 1];
    const ordered = [...search.options.filter((o) => o.label === last), ...search.options.filter((o) => o.label !== last)];
    for (const opt of ordered) {
      if (search.budget <= 0 || search.longest.hits >= COMBO_MAX_HITS) return;
      search.budget--;
      const next = tryOption(s, opt, search.cfg, false);
      if (next) {
        route.push(opt.label);
        explore(search, next, route);
        route.pop();
      }
    }
    return;
  }
  // At the start: try every opening move first, then give each one that
  // landed a fair share of the budget, so the first few cannot use it all.
  const landed: { label: string; state: SimState }[] = [];
  for (const opt of search.options) {
    search.budget--;
    const next = tryOption(s, opt, search.cfg, true);
    if (next) landed.push({ label: opt.label, state: next });
  }
  for (let i = 0; i < landed.length; i++) {
    if (search.budget <= 0 || search.longest.hits >= COMBO_MAX_HITS) return;
    const share = Math.ceil(search.budget / (landed.length - i));
    const keep = search.budget - share;
    search.budget = share;
    route.push(landed[i].label);
    explore(search, landed[i].state, route);
    route.pop();
    search.budget += keep;
  }
}

/** The strongest and the longest combo for one victim at one starting damage. */
function searchOne(attacker: CharacterDef, victim: CharacterDef, startDamage: number, withSuper: boolean): Search {
  const cfg: MatchConfig = { stage: LAB, chars: [attacker, victim] };
  const s = createState(cfg);
  s.fighters[1].damage = startDamage;
  s.fighters[1].facing = -1;
  if (withSuper) s.fighters[0].meter = METER_MAX;
  const none: Combo = { hits: 0, damage: 0, route: [], victim: victim.name, startDamage };
  const search: Search = {
    cfg,
    options: withSuper ? OPTIONS_WITH_SUPER : OPTIONS,
    budget: SEARCH_BUDGET,
    startDamage,
    strongest: none,
    longest: none,
    seen: new Set(),
  };
  explore(search, s, []);
  return search;
}

export interface ComboReport {
  /** The most damaging combo found. */
  strongest: Combo;
  /** The longest combo found. */
  longest: Combo;
  /** The most damaging combo found with a full super meter. */
  withSuper: Combo;
  /** Problems, in plain words. Empty when the character's combos are fine. */
  errors: string[];
}

function describe(combo: Combo): string {
  return `${combo.route.join(' > ')} (on a ${combo.victim} fighter at ${combo.startDamage / 10}%)`;
}

/**
 * Search a character's combos against light, medium and heavy victims: once
 * with an empty super meter, and once with a full one.
 */
export function checkCombos(attacker: CharacterDef): ComboReport {
  let strongest: Combo | null = null;
  let longest: Combo | null = null;
  let withSuper: Combo | null = null;
  for (const dummy of DUMMIES) {
    for (const startDamage of START_DAMAGE) {
      const found = searchOne(attacker, dummy, startDamage, false);
      if (!strongest || found.strongest.damage > strongest.damage) strongest = found.strongest;
      if (!longest || found.longest.hits > longest.hits) longest = found.longest;
    }
    // With a full meter the super can end a combo. Low damage is enough to
    // see how a character leads into it.
    const found = searchOne(attacker, dummy, START_DAMAGE[1], true);
    if (!withSuper || found.strongest.damage > withSuper.damage) withSuper = found.strongest;
    if (!longest || found.longest.hits > longest.hits) longest = found.longest;
  }
  const errors: string[] = [];
  if (longest && longest.hits >= COMBO_MAX_HITS) {
    errors.push(
      `a combo of ${longest.hits} hits or more was found, so it may never end: ${describe(longest)}`,
    );
  }
  if (strongest && strongest.damage > COMBO_DAMAGE_LIMIT) {
    errors.push(
      `one combo deals ${strongest.damage / 10}% damage, but the limit is ` +
        `${COMBO_DAMAGE_LIMIT / 10}%: ${describe(strongest)}`,
    );
  }
  if (withSuper && withSuper.damage > COMBO_SUPER_LIMIT) {
    errors.push(
      `one combo into the super deals ${withSuper.damage / 10}% damage, but the limit is ` +
        `${COMBO_SUPER_LIMIT / 10}%: ${describe(withSuper)}`,
    );
  }
  return { strongest: strongest!, longest: longest!, withSuper: withSuper!, errors };
}
