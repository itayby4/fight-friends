// How does a fighter lose stocks? Thinking bots play 12 matches, and every
// knock-out is counted as "hit off" (hit in the last two seconds) or "fell"
// (no recent hit). Many falls point at a recovery problem, in a character or
// in the bots, rather than at balance.
//
//   npm run why-ko -- characters/builtin/scrapper/character.json characters/builtin/zippy/character.json
import { readFileSync } from 'node:fs';
import { makeRng } from '../src/balance/bot';
import { makeSmartBot } from '../src/balance/smartbot';
import { validateCharacter } from '../src/balance/validate';
import { stages } from '../src/game/stages';
import { createState, step } from '../src/sim/sim';
import { Action, Winner, type SimEvent } from '../src/sim/types';

const load = (p: string) => validateCharacter(JSON.parse(readFileSync(p, 'utf8'))).character!;
const me = load(process.argv[2] ?? 'characters/builtin/scrapper/character.json');
const foe = load(process.argv[3] ?? 'characters/builtin/zippy/character.json');
let selfKo = 0;
let hitKo = 0;
let wins = 0;
const actions: Record<string, number> = {};
for (let n = 0; n < 12; n++) {
  const cfg = { stage: stages[n % 3].def, chars: [me, foe] };
  const s = createState(cfg);
  const rng = makeRng(100 + n);
  const bots = [makeSmartBot(0, cfg, rng), makeSmartBot(1, cfg, rng)];
  let lastHit = -999;
  const events: SimEvent[] = [];
  let lastAction = 0;
  while (s.winner === Winner.None && s.tick < 20000) {
    events.length = 0;
    const f = s.fighters[0];
    if (f.action !== Action.Dead) lastAction = f.action * 100 + f.move;
    step(s, [bots[0](s), bots[1](s)], cfg, events);
    for (const e of events) {
      if (e.type === 'hit' && e.player === 0) lastHit = s.tick;
      if (e.type === 'ko' && e.player === 0) {
        if (s.tick - lastHit < 120) hitKo++;
        else {
          selfKo++;
          actions[lastAction] = (actions[lastAction] ?? 0) + 1;
        }
      }
    }
  }
  if (s.winner === 0) wins++;
}
console.log({ wins, hitKo, selfKo, lastActionBeforeSelfKo: actions });
