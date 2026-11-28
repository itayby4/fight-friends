import { fromPx } from '../../sim/fixed';
import type { StageDef } from '../../sim/stage';
import { junkyard } from './junkyard';

/** A stage plus the colours it is drawn with. */
export interface StageInfo {
  def: StageDef;
  sky: string;
  /** Far-away shapes behind the stage, and their small details. */
  far: string;
  farDetail: string;
  /** The solid ground, its top plate and the plate's rivets. */
  ground: string;
  groundDetail: string;
  plate: string;
  plateLight: string;
  rivet: string;
  /** Address of a 640x360 background picture, if the stage has one. */
  art?: string;
}

// Background pictures, one per stage, named after the stage file name.
// A stage without one is drawn from the colours alone.
const ART = import.meta.glob<string>('./art/*.png', { eager: true, query: '?url', import: 'default' });
function artFor(name: string): string | undefined {
  return ART[`./art/${name}.png`];
}

/** A long flat roof. Nothing to fall through, so fights stay on the ground. */
const rooftop: StageDef = {
  name: 'Rooftop',
  solids: [{ left: fromPx(70), right: fromPx(570), top: fromPx(270), bottom: fromPx(420) }],
  platforms: [
    { x1: fromPx(130), x2: fromPx(230), y: fromPx(212) },
    { x1: fromPx(410), x2: fromPx(510), y: fromPx(212) },
  ],
  blast: { left: fromPx(-110), right: fromPx(750), top: fromPx(-170), bottom: fromPx(470) },
  spawns: [
    { x: fromPx(210), y: fromPx(270) },
    { x: fromPx(430), y: fromPx(270) },
    { x: fromPx(130), y: fromPx(270) },
    { x: fromPx(510), y: fromPx(270) },
  ],
  respawnY: fromPx(100),
};

/** Two towers with a gap between them and one bridge above it. */
const towers: StageDef = {
  name: 'Twin Towers',
  solids: [
    { left: fromPx(100), right: fromPx(285), top: fromPx(250), bottom: fromPx(300) },
    { left: fromPx(355), right: fromPx(540), top: fromPx(250), bottom: fromPx(300) },
  ],
  platforms: [
    { x1: fromPx(265), x2: fromPx(375), y: fromPx(192) },
    { x1: fromPx(120), x2: fromPx(200), y: fromPx(150) },
    { x1: fromPx(440), x2: fromPx(520), y: fromPx(150) },
  ],
  blast: { left: fromPx(-120), right: fromPx(760), top: fromPx(-170), bottom: fromPx(480) },
  spawns: [
    { x: fromPx(190), y: fromPx(250) },
    { x: fromPx(450), y: fromPx(250) },
    { x: fromPx(160), y: fromPx(150) },
    { x: fromPx(480), y: fromPx(150) },
  ],
  respawnY: fromPx(90),
};

export const stages: StageInfo[] = [
  {
    def: junkyard,
    sky: '#2b1b3d',
    far: '#3a2550',
    farDetail: '#4a3163',
    ground: '#6b4a3a',
    groundDetail: '#54392c',
    plate: '#d9621f',
    plateLight: '#ffb347',
    rivet: '#7a2e0e',
    art: artFor('junkyard'),
  },
  {
    def: rooftop,
    sky: '#14253d',
    far: '#1d3557',
    farDetail: '#f4d35e',
    ground: '#4a5568',
    groundDetail: '#394150',
    plate: '#8d99ae',
    plateLight: '#d5dde5',
    rivet: '#2b3340',
    art: artFor('rooftop'),
  },
  {
    def: towers,
    sky: '#3d1b2b',
    far: '#55263a',
    farDetail: '#6e3350',
    ground: '#3f5f4a',
    groundDetail: '#2f4838',
    plate: '#6fbf73',
    plateLight: '#b9f0b0',
    rivet: '#24402c',
    art: artFor('towers'),
  },
];
