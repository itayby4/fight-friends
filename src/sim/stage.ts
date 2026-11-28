import type { Rect } from './types';

/** A thin platform you can jump up through and drop down through. */
export interface Platform {
  x1: number;
  x2: number;
  y: number;
}

/** All sizes are in units (see fixed.ts). */
export interface StageDef {
  name: string;
  /** Solid blocks. */
  solids: Rect[];
  platforms: Platform[];
  /** A fighter outside this box is knocked out. */
  blast: Rect;
  /** Where each player starts, standing on the ground. */
  spawns: { x: number; y: number }[];
  /** Height a fighter drops in from after a knock-out. */
  respawnY: number;
}
