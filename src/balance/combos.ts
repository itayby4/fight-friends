// The combo finder. It searches for "true combos": chains of hits where the
// victim never gets a chance to act in between. A character is unfair if one
// of its combos never ends, or takes off too much damage in one go.
//
// The search plays the real fight simulation, so it finds what a player
// could really do. It tries a fixed list of simple follow-ups after every
// hit, so it can miss a very precise combo. It is a strong check, not proof.

import { loadCharacter, type CharacterDef } from '../sim/character';
import { fromPx } from '../sim/fixed';
import { Btn } from '../sim/input';
import { cloneState, createState, step, type MatchConfig } from '../sim/sim';
import type { StageDef } from '../sim/stage';
import { Action, type SimState } from '../sim/types';

/** A combo with this many hits is treated as one that may never end. */
export const COMBO_MAX_HITS = 9;
/** Most damage one combo may do, in tenths of a percent. */
export const COMBO_DAMAGE_LIMIT = 600;
/** How many follow-ups to try per search before giving up. */
const SEARCH_BUDGET = 1500;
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

type MoveName = 'neutral' | 'side' | 'up' | 'air' | 'special' | 'grab';

interface Option {
  label: string;
  /** Jump first, then attack in the air. */
  jump: boolean;
  /** Ticks to move toward the victim before attacking. */
  wait: number;
  move: MoveName;
}

const OPTIONS: Option[] = [];
for (const move of ['neutral', 'side', 'up', 'special'] as const) {
  for (const wait of [0, 3, 6, 10, 16]) {
    OPTIONS.push({ label: wait ? `walk ${wait}, ${move}` : move, jump: false, wait, move });
  }
}
for (const wait of [0, 3, 6]) {
  OPTIONS.push({ label: wait ? `walk ${wait}, grab` : 'grab', jump: false, wait, move: 'grab' });
}
for (const move of ['air', 'up', 'special'] as const) {
  for (const wait of [1, 4, 8, 12]) {
    OPTIONS.push({ label: `jump, wait ${wait}, ${move}`, jump: true, wait, move });
  }
}

function attackButtons(move: MoveName, toward: number): number {
  switch (move) {
    case 'neutral':
      return Btn.Attack;
    case 'side':
    case 'air':
      return toward | Btn.Attack;
    case 'up':
      return Btn.Up | Btn.Attack;
    case 'special':
      return toward | Btn.Special;
    case 'grab':
      return Btn.Shield | Btn.Attack;
  }
}

/**
 * Try one follow-up. Returns the state right after it hits, or null if it
 * missed or the victim got free first.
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
    if (s.hitstop === 0) {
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
    if (!opening && s.hitstop === 0 && v.action !== Action.Hitstun) return null;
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
  budget: number;
  startDamage: number;
  strongest: Combo;
  longest: Combo;
}

function explore(search: Search, s: SimState, route: string[]): void {
  const dealt = s.fighters[1].damage - search.startDamage;
  const found = { hits: route.length, damage: dealt, route: [...route] };
  if (dealt > search.strongest.damage) search.strongest = { ...search.strongest, ...found };
  if (route.length > search.longest.hits) search.longest = { ...search.longest, ...found };
  if (route.length >= COMBO_MAX_HITS) return;
  for (const opt of OPTIONS) {
    if (search.budget <= 0 || search.longest.hits >= COMBO_MAX_HITS) return;
    search.budget--;
    const next = tryOption(s, opt, search.cfg, route.length === 0);
    if (next) {
      route.push(opt.label);
      explore(search, next, route);
      route.pop();
    }
  }
}

/** The strongest and the longest combo for one victim at one starting damage. */
function searchOne(attacker: CharacterDef, victim: CharacterDef, startDamage: number): Search {
  const cfg: MatchConfig = { stage: LAB, chars: [attacker, victim] };
  const s = createState(cfg);
  s.fighters[1].damage = startDamage;
  s.fighters[1].facing = -1;
  const none: Combo = { hits: 0, damage: 0, route: [], victim: victim.name, startDamage };
  const search: Search = {
    cfg,
    budget: SEARCH_BUDGET,
    startDamage,
    strongest: none,
    longest: none,
  };
  explore(search, s, []);
  return search;
}

export interface ComboReport {
  /** The most damaging combo found. */
  strongest: Combo;
  /** The longest combo found. */
  longest: Combo;
  /** Problems, in plain words. Empty when the character's combos are fine. */
  errors: string[];
}

function describe(combo: Combo): string {
  return `${combo.route.join(' > ')} (on a ${combo.victim} fighter at ${combo.startDamage / 10}%)`;
}

/** Search a character's combos against light, medium and heavy victims. */
export function checkCombos(attacker: CharacterDef): ComboReport {
  let strongest: Combo | null = null;
  let longest: Combo | null = null;
  for (const dummy of DUMMIES) {
    for (const startDamage of START_DAMAGE) {
      const found = searchOne(attacker, dummy, startDamage);
      if (!strongest || found.strongest.damage > strongest.damage) strongest = found.strongest;
      if (!longest || found.longest.hits > longest.hits) longest = found.longest;
    }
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
  return { strongest: strongest!, longest: longest!, errors };
}
