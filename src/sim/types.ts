// The complete state of a fight. Everything here is a whole number or a
// boolean, so a state can be copied, compared and hashed exactly.

export const Action = {
  Free: 0,
  Attack: 1,
  Hitstun: 2,
  Dead: 3,
  Shield: 4,
  Dodge: 5,
  Grab: 6,
  /** Hanging from the edge of the stage. */
  Ledge: 7,
} as const;

export const MoveSlot = {
  None: 0,
  Neutral: 1,
  Side: 2,
  Up: 3,
  Air: 4,
  Special: 5,
  /** Down + attack on the ground. */
  Down: 6,
  /** Attack while running at full speed. */
  Dash: 7,
  /** Up + attack in the air. */
  AirUp: 8,
  /** Down + attack in the air. */
  AirDown: 9,
  /** The super move, when the meter is full. */
  Super: 10,
  /** A swing of a bat item. */
  Bat: 11,
  /** Throwing a bomb item. */
  Toss: 12,
} as const;

/**
 * Who won. A winner is a player number (0 for player 1, and so on), or one
 * of these.
 */
export const Winner = {
  None: -1,
  Draw: -2,
  P1: 0,
  P2: 1,
} as const;

export interface FighterState {
  /** Centre of the feet, in units. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 1 = facing right, -1 = facing left. */
  facing: number;
  grounded: boolean;
  airJumps: number;
  /** Rising from a jump with the button still held. Letting go cuts the jump short. */
  jumping: boolean;
  fastFall: boolean;
  /** The special was already used since the last landing or hit. */
  specialUsed: boolean;
  action: number;
  move: number;
  moveFrame: number;
  /** Who the current move already hit or caught: one bit per player. */
  hitMask: number;
  /** Hitstun ticks left, or ticks until respawn. */
  timer: number;
  /** Damage in tenths of a percent. */
  damage: number;
  stocks: number;
  /** Hits taken in the current combo. */
  combo: number;
  comboTimer: number;
  /** Ticks of invulnerability left. */
  invuln: number;
  /** Shield strength left, in tenths of a percent of damage it can absorb. */
  shield: number;
  /** The tick this fighter lost their last stock, or -1. Sets the places at the end. */
  outTick: number;
  /** The current attack really hit someone (not a shield), so its ending can be cancelled. */
  connected: boolean;
  /** The moves used in the current attack chain: one bit per move slot. */
  chainUsed: number;
  /** Attack and special presses kept from a freeze, used on the next tick. */
  buffered: number;
  /** The super meter, 0 to METER_MAX. */
  meter: number;
  /** Ticks left in which the second button can still turn this attack into a super. */
  superArm: number;
  /** The ledge being held (an index into the stage's ledges), or -1. */
  ledge: number;
  /** A ledge was caught since the last landing or hit, so no new catch yet. */
  ledgeUsed: boolean;
  /** Ticks before a ledge catch makes the fighter safe from hits again. */
  ledgeLock: number;
  /** Bat swings left, or 0. */
  bat: number;
  /** The fuse of a bomb being held, in ticks, or 0 for none. */
  bomb: number;
  prevButtons: number;
}

/** An item lying on the stage or flying through the air. */
export interface Item {
  /** See ItemKind in sim.ts. */
  kind: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  grounded: boolean;
  /** Ticks left before a bomb explodes. */
  fuse: number;
  /** Who threw it, or -1. */
  owner: number;
  /** Ticks left in which a thrown bomb cannot hurt its thrower. */
  safe: number;
}

export interface Projectile {
  owner: number;
  x: number;
  y: number;
  vx: number;
  life: number;
  /** A super blast rather than an ordinary shot. */
  big: boolean;
}

/**
 * Something that happened during a tick, for sounds and effects. Events are
 * not part of the state: the fight never reads them back.
 */
export interface SimEvent {
  type:
    | 'hit'
    | 'block'
    | 'shieldbreak'
    | 'ko'
    | 'jump'
    | 'land'
    | 'swing'
    | 'shoot'
    | 'dodge'
    | 'super'
    | 'ledge'
    | 'item'
    | 'boom'
    | 'end';
  /** The player it happened to (the victim for a hit). */
  player: number;
  /** For a hit or a block: the player who attacked. */
  attacker?: number;
  /** Where, in units. */
  x: number;
  y: number;
  /** For a hit: damage dealt in tenths of a percent. */
  power: number;
}

export interface SimState {
  tick: number;
  /** Ticks the fight stays frozen after a hit, to make hits feel heavy. */
  hitstop: number;
  /** Ticks the fight stays frozen while a super starts. */
  superFreeze: number;
  winner: number;
  fighters: FighterState[];
  projectiles: Projectile[];
  /** The fight's own random number, for item drops. Whole number, never 0. */
  rng: number;
  /** Ticks until the next item drop. */
  itemTimer: number;
  items: Item[];
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
