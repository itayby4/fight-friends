// The junk on the arena levels, as data. The simulation uses the numbers;
// the pictures are in src/game/arena/art.ts, drawn to fit these numbers.

export interface WeaponDef {
  name: string;
  /** Shots, blasts or fuel ticks it starts with. 0 for things that need none. */
  ammo: number;
  /** One line for the weapon rack and the help page. */
  note: string;
  /**
   * In the picture: where the hand holds it, and where shots come out, in
   * pixels from the top left corner of the picture.
   */
  hx: number;
  hy: number;
  mx: number;
  my: number;
  /** Worn, not held: picked up straight onto the fighter. */
  gear?: boolean;
  /** A gun: it points up while its fighter floats with jump held. */
  aims?: boolean;
  /** Not a weapon: only in challenges. It never moves and cannot be picked up. */
  fixed?: boolean;
}

export const WEAPONS: Record<string, WeaponDef> = {
  n: { name: 'NAIL GUN', ammo: 8, note: 'Eight fast nails. A small kick back.', hx: 3, hy: 4, mx: 13, my: 1, aims: true },
  a: {
    name: 'NAIL STRIP',
    ammo: 12,
    note: 'Hold use: 12 nails, fast. It shakes more the longer you hold.',
    hx: 5,
    hy: 4,
    mx: 17,
    my: 1,
    aims: true,
  },
  s: {
    name: 'STAPLE SCATTER',
    ammo: 2,
    note: 'Two blasts of seven staples. Short range. A big kick: fire it in the air to fly.',
    hx: 6,
    hy: 3,
    mx: 19,
    my: 1,
    aims: true,
  },
  v: {
    name: 'RIVET RIFLE',
    ammo: 3,
    note: 'Three rivets that go through glass and crates. It kicks you back hard.',
    hx: 6,
    hy: 4,
    mx: 23,
    my: 1,
    aims: true,
  },
  k: {
    name: 'FIREWORK BOX',
    ammo: 3,
    note: 'Three slow rockets. Each one goes off like a small bomb.',
    hx: 5,
    hy: 5,
    mx: 12,
    my: 1,
    aims: true,
  },
  b: {
    name: 'PIPE BOMB',
    ammo: 1,
    note: 'Use lights it, grab throws it. It goes off in 2.5 seconds, in your hands too.',
    hx: 3,
    hy: 6,
    mx: 3,
    my: 0,
  },
  r: { name: 'REBAR', ammo: 0, note: 'A swing that takes out a fighter and sends nails back.', hx: 2, hy: 2, mx: 24, my: 2 },
  l: {
    name: 'LEAF BLOWER',
    ammo: 150,
    note: 'Hold use to blow fighters and junk away. It takes nobody out: the pits do.',
    hx: 6,
    hy: 5,
    mx: 18,
    my: 2,
    aims: true,
  },
  d: {
    name: 'TRASH CAN LID',
    ammo: 0,
    note: 'Stops every shot from the front. Use bashes a fighter over.',
    hx: 3,
    hy: 6,
    mx: 3,
    my: 0,
  },
  c: { name: 'CRATE', ammo: 0, note: 'Cover. Throw it to knock a fighter over. Two shots break it.', hx: 7, hy: 7, mx: 7, my: 0 },
  h: { name: 'BUCKET', ammo: 0, note: 'Worn on the head. It stops one shot at the upper body.', hx: 6, hy: 6, mx: 6, my: 0, gear: true },
  j: { name: 'SPRING BOOTS', ammo: 0, note: 'Worn on the feet. One more jump in the air.', hx: 5, hy: 5, mx: 5, my: 0, gear: true },
  o: { name: 'CAN', ammo: 0, note: 'A target. Anything breaks it.', hx: 3, hy: 4, mx: 3, my: 0, fixed: true },
  x: { name: 'NAIL TURRET', ammo: 0, note: 'Fires a nail now and then. Its own nail breaks it.', hx: 6, hy: 6, mx: 12, my: 3, fixed: true },
};

/** The weapons in the order of the weapon rack. */
export const WEAPON_ORDER = ['n', 'a', 's', 'v', 'k', 'b', 'r', 'l', 'd', 'c', 'h', 'j'];

/** What a "?" on a level can turn into. */
export const ANY_WEAPON = ['n', 'a', 's', 'v', 'k', 'b', 'r', 'l', 'd'];

/** Things that fight: a level needs at least one. */
export function isWeapon(kind: string): boolean {
  return ANY_WEAPON.includes(kind) || kind === '?';
}
