// The arena: a second way to play Fight Friends, next to the brawl.
//
// One hit takes a fighter out. Everyone starts with empty hands and runs for
// the junk weapons on the level. The last fighter standing wins the round,
// and the first to win ten rounds wins the match. All fighters have the same
// body: only the look and the shout word are personal.
//
// Like the brawl, the arena simulation uses only whole numbers, so the same
// buttons always give the same match. Online play and replays depend on it.

import { FP } from '../sim/fixed';

/**
 * The version of the arena rules. Two copies of the game can only play an
 * online arena match together if this number is the same.
 */
export const ARENA_RULES_VERSION = 1;

/** Screen size in pixels. */
export const SCREEN_W = 640;
export const SCREEN_H = 360;
/** One tile is 16 by 16 pixels. A level is 40 tiles wide and 22 tiles high. */
export const TILE = 16;
export const COLS = 40;
export const ROWS = 22;
/** The level starts this many pixels below the top of the screen. */
export const TOP = 4;

/** Pixels to simulation units, for constants only. */
export function px(pixels: number): number {
  return Math.round(pixels * FP);
}

export const TU = TILE * FP;
export const TOPU = TOP * FP;
export const WU = SCREEN_W * FP;
export const HU = SCREEN_H * FP;

/** What a tile is. */
export const Tile = {
  Empty: 0,
  Solid: 1,
  /** Stops fighters and stops nothing that is fired: a shot breaks it. */
  Glass: 2,
  /** A thin platform: stand on it, jump up through it, drop down through it. */
  OneWay: 3,
} as const;

/** The arena buttons of one player, packed in one whole number (8 bits). */
export const ABtn = {
  Left: 1,
  Right: 2,
  /** Jump. Held in the air: float, and aim a gun up. Held while throwing: throw up. */
  Up: 4,
  /** Crouch, slide, drop down through a thin platform (with jump). */
  Down: 8,
  /** Fire, swing or light the thing in the hands. */
  Use: 16,
  /** Pick up or throw. */
  Grab: 32,
  /** Fall over on purpose, and get up again. */
  Rag: 64,
  Shout: 128,
} as const;

/** Who plays a fighter: a person (0), or the computer at a strength (1 to 3). */
export const BotLevel = { Person: 0, Easy: 1, Normal: 2, Hard: 3 } as const;

/**
 * A level as plain text: 22 rows of 40 characters.
 *
 *   .  empty           #  block            =  thin platform     G  glass
 *   S  start point     ?  any weapon
 *   n  nail gun        a  nail strip       s  staple scatter    v  rivet rifle
 *   k  firework box    b  pipe bomb        r  rebar             l  leaf blower
 *   d  trash can lid   c  crate            h  bucket            j  spring boots
 *   o  can (a target)  x  nail turret      F  flag              (the last three are for challenges)
 */
export interface LevelDef {
  name: string;
  /** The look: junkyard, rooftop or towers. */
  theme: string;
  rows: string[];
}

/** A challenge goal. A challenge is one round for one person. */
export interface ChallengeRules {
  /** Break every can, break every turret, touch the flag, or break every crate. */
  goal: 'targets' | 'turrets' | 'reach' | 'crates';
  /** The most ticks the challenge may take. */
  limit: number;
}

export interface ArenaConfig {
  /** How many fighters, 1 to 4. */
  players: number;
  /** For each fighter: a person (0) or the computer at a strength (1 to 3). */
  bots: number[];
  /** The levels of the match. Rounds take them in a random order. */
  levels: LevelDef[];
  seed: number;
  /** Round wins needed to win the match. Default 10. */
  target?: number;
  /** The score screen shows after every this many rounds. Default 5. */
  scoreEvery?: number;
  challenge?: ChallengeRules;
}

export type Phase =
  /** The fight. */
  | 'fight'
  /** One fighter is left: the camera closes in on them. */
  | 'end'
  /** The picture closes over the old level and opens on the next one. */
  | 'wipe'
  /** The score screen. */
  | 'scores'
  /** Someone won the match: the winners' stand. */
  | 'match'
  /** A challenge is over: nothing moves any more. */
  | 'over';

/** What a computer fighter remembers from tick to tick. */
export interface BotMemory {
  stuck: number;
  lastX: number;
  wander: number;
  wanderDir: number;
  aim: number;
  shoutAt: number;
  /** Ticks to keep jump held, for a full jump and not a short hop. */
  hold: number;
  /** The way on the jump map: from which standing place, to which goal, and the next move. */
  navFrom: number;
  navGoal: number;
  navTo: number;
  navKind: number;
}

export interface ArenaFighter {
  /** The middle of the feet, in units. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: number;
  grounded: boolean;
  /** A few ticks after running off an edge, a jump still works. */
  coyote: number;
  crouch: boolean;
  slide: boolean;
  /** Ticks left of falling through thin platforms. */
  dropT: number;
  /** Ticks spent as a ragdoll, or 0 when standing. */
  ragdoll: number;
  /** How far the body is turned while it tumbles, in thousandths of a radian. Only a look. */
  spin: number;
  alive: boolean;
  deadT: number;
  /** The id of the item in the hands, or -1. */
  held: number;
  /** A bucket on the head stops one shot at the head. */
  helmet: boolean;
  /** Spring boots give one jump in the air. */
  boots: boolean;
  airJump: number;
  fireCd: number;
  /** Ticks left of a rebar swing or a lid bash. */
  swing: number;
  /** How many shots in a row the nail strip has fired: its spread grows. */
  streak: number;
  shoutT: number;
  input: number;
  prev: number;
  score: number;
  kills: number;
  shouts: number;
  falls: number;
  /** Set for computer fighters. */
  bot: BotMemory | null;
}

export interface ArenaItem {
  id: number;
  kind: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  grounded: boolean;
  ammo: number;
  /** A lit pipe bomb counts down to 0 and goes off. */
  fuse: number;
  /** The fighter holding it, or -1. */
  holder: number;
  /** The fighter who threw it, or -1. */
  thrower: number;
  /** Ticks left in which a thrown thing knocks a fighter over. */
  thrownT: number;
  /** Still on its pad, where it waits and does not fall. */
  onPad: boolean;
  /** Hits left, for crates. */
  hp: number;
  /** Turn in thousandths of a radian, while it flies. Only a look. */
  spin: number;
  /** Turrets: which way they fire, and the ticks to the next shot. */
  facing: number;
  timer: number;
  dead: boolean;
}

export interface ArenaShot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  /** The fighter who fired it, or -1 for a turret. */
  owner: number;
  /** n nail, s staple, v rivet, k rocket. */
  kind: string;
  /** The weapon that fired it: n, a, s, v, k, or x for a turret. */
  src: string;
  age: number;
}

export interface ChallengeState {
  done: boolean;
  failed: boolean;
  /** How many of the goal things are done (cans broken, and so on). */
  count: number;
  total: number;
  /** The tick of the round when it was done. */
  time: number;
  /** How many things the player threw. */
  throws: number;
}

export interface ArenaState {
  tick: number;
  round: number;
  roundTick: number;
  phase: Phase;
  phaseT: number;
  /** The fighter who won the round (or the match on the stand), or -1. */
  winner: number;
  lastWinner: number;
  /** The level being played, as a position in the config's level list. */
  level: number;
  /** The level order of this pass through the list. */
  order: number[];
  orderAt: number;
  tiles: number[];
  /** Where the flag of a challenge is, in units, or -1. */
  flagX: number;
  flagY: number;
  fighters: ArenaFighter[];
  items: ArenaItem[];
  shots: ArenaShot[];
  nextId: number;
  rng: number;
  /** How many matches were played, for the stand. */
  matches: number;
  challenge: ChallengeState | null;
}

/** Something that happened in one tick, for sounds and effects. Positions in pixels. */
export interface ArenaEvent {
  type:
    | 'jump'
    | 'land'
    | 'shot'
    | 'blast'
    | 'rivet'
    | 'rocket'
    | 'boom'
    | 'glass'
    | 'crate'
    | 'click'
    | 'pick'
    | 'throw'
    | 'bonk'
    | 'ting'
    | 'swing'
    | 'fuse'
    | 'blow'
    | 'down'
    | 'shout'
    | 'target'
    | 'flag'
    | 'helmet'
    | 'round'
    | 'win'
    | 'match'
    | 'fail';
  x: number;
  y: number;
  /** The fighter it is about, or -1. */
  p: number;
  /** For 'down': the fighter who made the takedown, or -1. */
  by?: number;
  /** For 'down': how fast the body flies sideways, in pixels per tick. */
  vx?: number;
  /** For 'boom': the size in pixels. For 'shot': the kind of shot. */
  size?: number;
  kind?: string;
}
