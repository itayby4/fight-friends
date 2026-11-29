// Proof that two-player fights stay exactly the same while the fight code
// changes underneath (for example to allow more players). A fixture file
// holds recorded fights: the characters, the stage, every tick's buttons,
// and a checksum of the whole fight every 50 ticks. Replaying the buttons
// must give the same checksums.
//
// To record the fixture again (only when a rule change is MEANT to change
// fights), run:  RECORD=1 npx vitest run tests/twoplayer.test.ts

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/balance/bot';
import { makeSmartBot } from '../src/balance/smartbot';
import { roster } from '../src/game/roster';
import { stages } from '../src/game/stages';
import { loadCharacter, toRaw } from '../src/sim/character';
import { BTN_MASK } from '../src/sim/input';
import { createState, step, type MatchConfig } from '../src/sim/sim';
import { Winner, type SimEvent, type SimState } from '../src/sim/types';

const FIXTURE = new URL('./fixtures/twoplayer.json', import.meta.url);
const CHECK_EVERY = 50;

interface Run {
  stage: number;
  chars: Record<string, unknown>[];
  /** Two bytes per tick, base64. */
  inputs: string;
  checks: number[];
}

/**
 * Everything about a fight that a player could notice, written out in a
 * fixed order. Changes in how the state is stored (not what it means) do not
 * show up here.
 */
function describeTick(s: SimState, events: SimEvent[]): string {
  const parts: (number | string)[] = [s.tick, s.hitstop, s.winner === Winner.None ? 'N' : s.winner === Winner.Draw ? 'D' : s.winner];
  for (const f of s.fighters.slice(0, 2)) {
    parts.push(
      f.x, f.y, f.vx, f.vy, f.facing, +f.grounded, f.airJumps, +f.jumping, +f.fastFall,
      +f.specialUsed, f.action, f.move, f.moveFrame, +!!f.hitMask, f.timer, f.damage,
      f.stocks, f.combo, f.comboTimer, f.invuln, f.shield, f.prevButtons & BTN_MASK,
    );
  }
  for (const p of s.projectiles) parts.push('p', p.owner, p.x, p.y, p.vx, p.life);
  for (const e of events) parts.push('e', e.type, e.player, e.x, e.y, e.power);
  return parts.join(',');
}

function fnv(text: string, h: number): number {
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/** Replay a run's buttons and return its checksums. */
function replay(run: Run): number[] {
  const chars = run.chars.map((raw) => loadCharacter(raw));
  const cfg: MatchConfig = { stage: stages[run.stage].def, chars };
  const s = createState(cfg);
  const bytes = Buffer.from(run.inputs, 'base64');
  const checks: number[] = [];
  let h = 0x811c9dc5;
  const events: SimEvent[] = [];
  for (let t = 0; t * 2 < bytes.length; t++) {
    events.length = 0;
    step(s, [bytes[t * 2], bytes[t * 2 + 1]], cfg, events);
    h = fnv(describeTick(s, events), h);
    if ((t + 1) % CHECK_EVERY === 0) checks.push(h);
  }
  checks.push(h);
  return checks;
}

/** Make a run: thinking bots or button mashing, then record its buttons. */
function record(a: number, b: number, stage: number, seed: number, mash: boolean): Run {
  const cfg: MatchConfig = { stage: stages[stage].def, chars: [roster[a], roster[b]] };
  const s = createState(cfg);
  const rng = makeRng(seed);
  const bots = [makeSmartBot(0, cfg, rng, 20), makeSmartBot(1, cfg, rng, 20)];
  const bytes: number[] = [];
  let held = [0, 0];
  for (let t = 0; t < 2400 && s.winner === Winner.None; t++) {
    if (mash) {
      if (t % 4 === 0) held = [rng() & BTN_MASK, rng() & BTN_MASK];
    } else {
      held = [bots[0](s), bots[1](s)];
    }
    bytes.push(held[0], held[1]);
    step(s, held, cfg);
  }
  const run: Run = {
    stage,
    chars: [toRaw(roster[a]), toRaw(roster[b])],
    inputs: Buffer.from(bytes).toString('base64'),
    checks: [],
  };
  run.checks = replay(run);
  return run;
}

describe('two-player fights', () => {
  if (process.env.RECORD) {
    it('records the fixture', () => {
      const runs: Run[] = [];
      let seed = 11;
      for (let a = 0; a < roster.length; a++) {
        const b = (a + 1 + (a % 3)) % roster.length;
        runs.push(record(a, b, a % stages.length, seed++, false));
        runs.push(record(b, a, (a + 1) % stages.length, seed++, true));
      }
      writeFileSync(FIXTURE, JSON.stringify({ runs }));
      expect(runs.length).toBeGreaterThan(0);
    }, 300_000);
    return;
  }

  it.skipIf(!existsSync(FIXTURE))('play out exactly as recorded', () => {
    const { runs } = JSON.parse(readFileSync(FIXTURE, 'utf8')) as { runs: Run[] };
    for (const [i, run] of runs.entries()) {
      const checks = replay(run);
      const first = checks.findIndex((c, k) => c !== run.checks[k]);
      expect(first === -1 ? 'same' : `run ${i} differs from tick ${first * CHECK_EVERY}`).toBe('same');
    }
  }, 120_000);
});
