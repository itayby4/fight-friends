import { fromPx } from '../../sim/fixed';
import type { StageDef } from '../../sim/stage';

/** The first stage: one floating floor and three thin platforms. */
export const junkyard: StageDef = {
  name: 'Junkyard',
  solids: [{ left: fromPx(120), right: fromPx(520), top: fromPx(260), bottom: fromPx(300) }],
  platforms: [
    { x1: fromPx(165), x2: fromPx(265), y: fromPx(200) },
    { x1: fromPx(375), x2: fromPx(475), y: fromPx(200) },
    { x1: fromPx(270), x2: fromPx(370), y: fromPx(145) },
  ],
  blast: { left: fromPx(-120), right: fromPx(760), top: fromPx(-170), bottom: fromPx(480) },
  spawns: [
    { x: fromPx(230), y: fromPx(260) },
    { x: fromPx(410), y: fromPx(260) },
    // Players 3 and 4 start on the low platforms.
    { x: fromPx(215), y: fromPx(200) },
    { x: fromPx(425), y: fromPx(200) },
  ],
  respawnY: fromPx(90),
};
