import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/balance/bot';
import { junkyard } from '../src/game/stages/junkyard';
import { scrapper, zippy } from '../src/game/roster';
import { INPUT_DELAY, RollbackSession } from '../src/net/rollback';
import { BTN_MASK } from '../src/sim/input';
import { createState, hashState, step, type MatchConfig } from '../src/sim/sim';

const cfg: MatchConfig = { stage: junkyard, chars: [scrapper, zippy] };

interface Packet {
  due: number;
  data: string;
}

/**
 * Two sessions joined by a pretend internet connection. Messages take a
 * random time to arrive, and some never arrive at all.
 */
function playOnline(opts: {
  frames: number;
  seed: number;
  minLag: number;
  maxLag: number;
  lossPercent: number;
  lateStart?: number;
}) {
  const rng = makeRng(opts.seed);
  const queues: Packet[][] = [[], []];
  let now = 0;
  const link = (to: number) => (data: string) => {
    if (rng() % 100 < opts.lossPercent) return;
    const lag = opts.minLag + (rng() % (opts.maxLag - opts.minLag + 1));
    queues[to].push({ due: now + lag, data });
  };
  const sessions = [
    new RollbackSession(cfg, 0, link(1)),
    new RollbackSession(cfg, 1, link(0)),
  ];

  // Each player holds buttons for a few frames at a time, like a person.
  const held = [0, 0];
  const played: number[][] = [[], []];
  for (now = 0; now < opts.frames; now++) {
    for (let p = 0; p < 2; p++) {
      const arrived = queues[p].filter((m) => m.due <= now);
      queues[p] = queues[p].filter((m) => m.due > now);
      for (const m of arrived) sessions[p].receive(m.data);
    }
    for (let p = 0; p < 2; p++) {
      if (p === 1 && now < (opts.lateStart ?? 0)) continue;
      if (now % 5 === 0) held[p] = rng() & BTN_MASK;
      const before = sessions[p].currentFrame;
      sessions[p].update(held[p]);
      // Remember the buttons only for frames that were really played.
      if (sessions[p].currentFrame > before) played[p].push(held[p]);
    }
  }
  return { sessions, played };
}

/** Play the same buttons on one computer, with no network at all. */
function playOffline(played: number[][], frames: number) {
  const s = createState(cfg);
  for (let f = 0; f < frames; f++) {
    // A button pressed on frame N takes effect on frame N + INPUT_DELAY.
    const at = f - INPUT_DELAY;
    step(s, [at >= 0 ? (played[0][at] ?? 0) : 0, at >= 0 ? (played[1][at] ?? 0) : 0], cfg);
  }
  return s;
}

describe('rollback netcode', () => {
  it('both sides agree on the fight over a laggy connection', () => {
    const { sessions } = playOnline({ frames: 1500, seed: 11, minLag: 2, maxLag: 7, lossPercent: 0 });
    const [a, b] = sessions;
    expect(a.desynced).toBe(false);
    expect(b.desynced).toBe(false);
    const frames = Math.min(a.confirmedState.tick, b.confirmedState.tick);
    expect(frames).toBeGreaterThan(1000);
    expect(a.rollbacks).toBeGreaterThan(0);
  });

  it('the online fight is exactly the fight those buttons give offline', () => {
    const { sessions, played } = playOnline({
      frames: 1200,
      seed: 5,
      minLag: 1,
      maxLag: 6,
      lossPercent: 0,
    });
    for (const session of sessions) {
      const sure = session.confirmedState;
      const offline = playOffline(played, sure.tick);
      expect(hashState(sure)).toBe(hashState(offline));
    }
  });

  it('still agrees when a tenth of the messages are lost', () => {
    const { sessions } = playOnline({ frames: 1500, seed: 23, minLag: 2, maxLag: 8, lossPercent: 10 });
    expect(sessions[0].desynced).toBe(false);
    expect(sessions[1].desynced).toBe(false);
    expect(sessions[0].confirmedState.tick).toBeGreaterThan(900);
  });

  it('with no lag the screen never needs correcting', () => {
    const { sessions } = playOnline({ frames: 600, seed: 3, minLag: 1, maxLag: 1, lossPercent: 0 });
    expect(sessions[0].rollbacks).toBe(0);
    expect(sessions[1].rollbacks).toBe(0);
  });

  it('waits instead of guessing too far ahead when the other side goes quiet', () => {
    const sent: string[] = [];
    const alone = new RollbackSession(cfg, 0, (data) => sent.push(data));
    for (let i = 0; i < 100; i++) alone.update(0);
    expect(alone.stalled).toBe(true);
    expect(alone.currentFrame).toBeLessThan(20);
    expect(sent.length).toBe(100);
  });

  it('a player who starts late is caught up with', () => {
    const { sessions } = playOnline({
      frames: 1500,
      seed: 8,
      minLag: 2,
      maxLag: 5,
      lossPercent: 0,
      lateStart: 10,
    });
    const gap = Math.abs(sessions[0].currentFrame - sessions[1].currentFrame);
    expect(gap).toBeLessThan(6);
    expect(sessions[0].desynced).toBe(false);
  });

  it('ignores messages that are not real', () => {
    const session = new RollbackSession(cfg, 0, () => {});
    for (const junk of ['', 'hello', '{"k":"i","f":-5,"v":[1]}', '{"k":"i","f":0,"v":"x"}', '[]']) {
      expect(() => session.receive(junk)).not.toThrow();
    }
    session.update(0);
    expect(session.desynced).toBe(false);
  });
});
