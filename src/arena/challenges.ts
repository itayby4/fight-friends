// Challenges for one player. Each one teaches one thing of the arena with a
// short goal, and gives a bronze, silver or gold medal. The last one is a full
// match against three hard computer fighters.

import { buildLevel } from './levels';
import type { ChallengeRules, LevelDef } from './types';

export interface ChallengeDef {
  id: string;
  name: string;
  /** What to do, in one or two short sentences. */
  note: string;
  level: LevelDef;
  rules: ChallengeRules | null;
  /** The most seconds for silver and for gold. Finishing at all gives bronze. */
  silver: number;
  gold: number;
  /** Medals needed before it opens. */
  needs: number;
  /** A full match against the computer instead of a goal on one level. */
  match?: boolean;
}

const fill = (ch: string, n: number): string => ch.repeat(n);

function block(row: number, col: number, w: number, h: number, ch = '#'): [number, number, string][] {
  return Array.from({ length: h }, (_, i) => [row + i, col, fill(ch, w)] as [number, number, string]);
}

const SECOND = 60;

export const CHALLENGES: ChallengeDef[] = [
  {
    id: 'cans',
    name: 'NAIL TEN CANS',
    note: 'Ten cans, eight nails. Throw the crate at the last cans.',
    level: buildLevel('NAIL TEN CANS', 'junkyard', [
      ...block(19, 0, 40, 3),
      [15, 4, fill('=', 9)],
      [15, 27, fill('=', 9)],
      [11, 14, fill('=', 12)],
      [7, 4, fill('=', 7)],
      [7, 29, fill('=', 7)],
      [18, 8, 'S'],
      [18, 12, 'n'],
      [18, 16, 'c'],
      [18, 22, 'o'],
      [18, 37, 'o'],
      [14, 6, 'o'],
      [14, 33, 'o'],
      [10, 16, 'o'],
      [10, 23, 'o'],
      [6, 6, 'o'],
      [6, 32, 'o'],
      [18, 2, 'o'],
      [14, 10, 'o'],
    ]),
    rules: { goal: 'targets', limit: 60 * SECOND },
    silver: 30,
    gold: 18,
    needs: 0,
  },
  {
    id: 'blast',
    name: 'BLAST JUMP',
    note: 'The flag is too high for a jump. Turn your back to the ledge and fire the staple scatter in the air.',
    level: buildLevel('BLAST JUMP', 'towers', [
      ...block(19, 0, 40, 3),
      ...block(14, 22, 18, 5),
      ...block(9, 30, 10, 5),
      [18, 4, 'S'],
      [18, 12, 's'],
      [18, 17, 's'],
      [13, 25, 's'],
      [8, 36, 'F'],
    ]),
    rules: { goal: 'reach', limit: 60 * SECOND },
    silver: 25,
    gold: 12,
    needs: 0,
  },
  {
    id: 'potato',
    name: 'HOT POTATO',
    note: 'Three crates, two pipe bombs. Light a bomb, throw it, and break all three.',
    level: buildLevel('HOT POTATO', 'rooftop', [
      ...block(19, 0, 40, 3),
      [15, 24, fill('=', 10)],
      [11, 8, fill('=', 10)],
      [11, 28, fill('=', 9)],
      [18, 4, 'S'],
      [18, 9, 'b'],
      [18, 14, 'b'],
      [18, 33, 'c'],
      [14, 27, 'c'],
      [10, 31, 'c'],
    ]),
    rules: { goal: 'crates', limit: 45 * SECOND },
    silver: 25,
    gold: 12,
    needs: 0,
  },
  {
    id: 'back',
    name: 'SEND IT BACK',
    note: 'Four nail turrets. Swing the rebar just as a nail comes, and it flies back at the turret.',
    level: buildLevel('SEND IT BACK', 'junkyard', [
      ...block(19, 0, 40, 3),
      [15, 0, fill('=', 9)],
      [15, 31, fill('=', 9)],
      [18, 19, 'S'],
      [18, 21, 'r'],
      [18, 1, 'x'],
      [18, 38, 'x'],
      [14, 2, 'x'],
      [14, 37, 'x'],
    ]),
    rules: { goal: 'turrets', limit: 60 * SECOND },
    silver: 35,
    gold: 20,
    needs: 0,
  },
  {
    id: 'slide',
    name: 'DUCK AND SLIDE',
    note: 'Run, then hold down to slide under the low roofs. Stay low where the turrets fire.',
    level: buildLevel('DUCK AND SLIDE', 'rooftop', [
      ...block(19, 0, 40, 3),
      ...block(15, 9, 4, 2),
      ...block(15, 22, 4, 2),
      ...block(18, 35, 2, 1),
      [17, 35, 'x'],
      [16, 1, fill('=', 5)],
      [15, 2, 'x'],
      [18, 3, 'S'],
      [18, 38, 'F'],
    ]),
    rules: { goal: 'reach', limit: 40 * SECOND },
    silver: 20,
    gold: 11,
    needs: 6,
  },
  {
    id: 'ten',
    name: 'FIRST TO 10',
    note: 'A full match against three hard computer fighters. Win by 3 for silver, by 5 for gold.',
    level: buildLevel('FIRST TO 10', 'junkyard', []),
    rules: null,
    silver: 3,
    gold: 5,
    needs: 10,
    match: true,
  },
];

/**
 * The medal for a result: 0 none, 1 bronze, 2 silver, 3 gold.
 * @param value seconds for a goal challenge, or the winning margin for the match
 */
export function medalFor(def: ChallengeDef, done: boolean, value: number): number {
  if (!done) return 0;
  if (def.match) return value >= def.gold ? 3 : value >= def.silver ? 2 : 1;
  return value <= def.gold ? 3 : value <= def.silver ? 2 : 1;
}

export const MEDAL_NAMES = ['', 'BRONZE', 'SILVER', 'GOLD'];
