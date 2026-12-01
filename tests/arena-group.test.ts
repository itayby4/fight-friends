import { describe, expect, it } from 'vitest';
import { makeRng } from '../src/balance/bot';
import { LEVELS } from '../src/arena/levels';
import { cloneArena, createArena, hashArena, stepArena } from '../src/arena/sim';
import type { ArenaConfig, ArenaEvent, ArenaState } from '../src/arena/types';
import { GroupSession, HASH_EVERY, INPUT_DELAY, type RollbackGame } from '../src/net/group';

function arenaGame(cfg: ArenaConfig): RollbackGame<ArenaState, ArenaEvent> {
  return {
    create: () => createArena(cfg),
    clone: cloneArena,
    step: (s, inputs, events) => stepArena(s, cfg, inputs, events),
    hash: hashArena,
  };
}

function config(bots: number[], seed = 77): ArenaConfig {
  return { players: bots.length, bots, levels: LEVELS.slice(0, 4), seed, target: 10, scoreEvery: 5 };
}

interface Packet {
  due: number;
  from: number;
  data: string;
}

/**
 * Sessions joined in a star by a pretend internet connection. Player 0 is
 * the host. Messages take a random time to arrive, and some never arrive.
 */
function playStar(opts: {
  cfg: ArenaConfig;
  frames: number;
  seed: number;
  minLag: number;
  maxLag: number;
  lossPercent: number;
  /** A player who starts this many frames late. */
  late?: { player: number; frames: number };
  /** A different config for one player, to make a mistake on purpose. */
  wrong?: { player: number; cfg: ArenaConfig };
}) {
  const rng = makeRng(opts.seed);
  const { cfg } = opts;
  const computers = cfg.bots.flatMap((b, i) => (b > 0 ? [i] : []));
  const people = cfg.bots.flatMap((b, i) => (b > 0 ? [] : [i]));
  const queues: Packet[][] = cfg.bots.map(() => []);
  let now = 0;
  let messages = 0;
  const link = (from: number) => (data: string, to: number) => {
    messages++;
    // A friend only has a link to the host.
    const target = from === 0 ? to : 0;
    if (rng() % 100 < opts.lossPercent) return;
    const lag = opts.minLag + (rng() % (opts.maxLag - opts.minLag + 1));
    queues[target].push({ due: now + lag, from, data });
  };
  const sessions = new Map<number, GroupSession<ArenaState, ArenaEvent>>();
  for (const p of people) {
    const own = opts.wrong?.player === p ? opts.wrong.cfg : cfg;
    sessions.set(p, new GroupSession(arenaGame(own), cfg.players, p, link(p), computers));
  }

  // Each person holds buttons for a few frames at a time, like a person.
  const held = cfg.bots.map(() => 0);
  const played: number[][] = cfg.bots.map(() => []);
  for (now = 0; now < opts.frames; now++) {
    for (const p of people) {
      const arrived = queues[p].filter((m) => m.due <= now);
      queues[p] = queues[p].filter((m) => m.due > now);
      for (const m of arrived) sessions.get(p)!.receive(m.data, m.from);
    }
    for (const p of people) {
      if (opts.late?.player === p && now < opts.late.frames) continue;
      if (now % 5 === 0) held[p] = rng() & 255;
      const session = sessions.get(p)!;
      const before = session.currentFrame;
      session.update(held[p]);
      // Remember the buttons only for frames that were really played.
      if (session.currentFrame > before) played[p].push(held[p]);
    }
  }
  return { sessions: people.map((p) => sessions.get(p)!), played, messages };
}

/** Play the same buttons on one computer, with no network at all. */
function playOffline(cfg: ArenaConfig, played: number[][], frames: number): ArenaState {
  const s = createArena(cfg);
  for (let f = 0; f < frames; f++) {
    // A button pressed on frame N takes effect on frame N + INPUT_DELAY.
    const at = f - INPUT_DELAY;
    stepArena(
      s,
      cfg,
      played.map((buttons) => (at >= 0 ? (buttons[at] ?? 0) : 0)),
    );
  }
  return s;
}

/**
 * Every player's sure game is exactly the game those buttons give offline.
 * So all players agree with each other, frame by frame.
 */
function expectAllAgree(cfg: ArenaConfig, sessions: GroupSession<ArenaState, ArenaEvent>[], played: number[][]) {
  for (const session of sessions) {
    expect(session.desynced).toBe(false);
    const sure = session.confirmedState;
    expect(sure.tick).toBe(session.confirmedFrame);
    expect(hashArena(sure)).toBe(hashArena(playOffline(cfg, played, sure.tick)));
  }
  const frames = sessions.map((s) => s.confirmedFrame);
  expect(Math.max(...frames) - Math.min(...frames)).toBeLessThan(30);
}

describe('group rollback (arena online)', () => {
  it('three people and one computer agree over a laggy, lossy star', () => {
    const cfg = config([0, 0, 0, 2]);
    const { sessions, played } = playStar({ cfg, frames: 1500, seed: 4, minLag: 1, maxLag: 6, lossPercent: 8 });
    expectAllAgree(cfg, sessions, played);
    for (const s of sessions) expect(s.confirmedFrame).toBeGreaterThan(900);
    expect(sessions.reduce((n, s) => n + s.rollbacks, 0)).toBeGreaterThan(0);
  });

  it('four people agree, with a friend who starts late', () => {
    const cfg = config([0, 0, 0, 0], 1234);
    const { sessions, played } = playStar({
      cfg,
      frames: 1500,
      seed: 9,
      minLag: 2,
      maxLag: 5,
      lossPercent: 5,
      late: { player: 3, frames: 40 },
    });
    expectAllAgree(cfg, sessions, played);
    for (const s of sessions) expect(s.confirmedFrame).toBeGreaterThan(800);
    const frames = sessions.map((s) => s.currentFrame);
    expect(Math.max(...frames) - Math.min(...frames)).toBeLessThan(8);
    expect(sessions.reduce((n, s) => n + s.rollbacks, 0)).toBeGreaterThan(0);
  });

  it('two people and two computers agree across new rounds', () => {
    // Longer than the 45 second round limit, so the round and level change.
    const cfg = config([0, 3, 0, 1], 99);
    const { sessions, played } = playStar({ cfg, frames: 3300, seed: 17, minLag: 1, maxLag: 4, lossPercent: 0 });
    expectAllAgree(cfg, sessions, played);
    expect(sessions[0].confirmedFrame).toBeGreaterThan(3000);
    expect(sessions[0].confirmedState.round).toBeGreaterThan(1);
  });

  it('with no lag the screen never needs correcting', () => {
    const cfg = config([0, 0, 0]);
    const { sessions } = playStar({ cfg, frames: 400, seed: 3, minLag: 1, maxLag: 1, lossPercent: 0 });
    // Friends hear each other through the host, one frame later; still within the input delay.
    for (const s of sessions) expect(s.rollbacks).toBe(0);
  });

  it('finds a player whose game is different', () => {
    const cfg = config([0, 0, 0]);
    const other = config([0, 0, 0], 555);
    const { sessions } = playStar({
      cfg,
      frames: 300,
      seed: 21,
      minLag: 1,
      maxLag: 3,
      lossPercent: 0,
      wrong: { player: 2, cfg: other },
    });
    // The host sees the difference, and so does the friend with the other game.
    expect(sessions[0].desynced).toBe(true);
    expect(sessions[2].desynced).toBe(true);
    // The friend with the same game as the host sees none.
    expect(sessions[1].desynced).toBe(false);
    expect(sessions[0].confirmedFrame).toBeGreaterThan(HASH_EVERY * 2);
  });

  it('waits instead of guessing too far ahead when the others go quiet', () => {
    const sent: string[] = [];
    const alone = new GroupSession(arenaGame(config([0, 0, 2])), 3, 0, (data) => sent.push(data), [2]);
    for (let i = 0; i < 100; i++) alone.update(0);
    expect(alone.stalled).toBe(true);
    expect(alone.currentFrame).toBeLessThan(20);
    // One message a frame to the one friend; the computer gets nothing.
    expect(sent.length).toBe(100);
  });

  it('the host passes a friend\'s buttons on, and refuses a friend speaking for someone else', () => {
    const sent: { data: string; to: number }[] = [];
    const host = new GroupSession(arenaGame(config([0, 0, 0])), 3, 0, (data, to) => sent.push({ data, to }));
    host.receive(JSON.stringify({ k: 'i', p: 1, f: 0, v: [5, 6], a: 0 }), 1);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(2);
    expect(JSON.parse(sent[0].data)).toEqual({ k: 'i', p: 1, f: 0, v: [5, 6], a: 0 });

    // Friend 1 may not send buttons for friend 2, nor for the host.
    host.receive(JSON.stringify({ k: 'i', p: 2, f: 0, v: [7], a: 0 }), 1);
    host.receive(JSON.stringify({ k: 'i', p: 0, f: 0, v: [7], a: 0 }), 1);
    expect(sent).toHaveLength(1);
  });

  it('ignores messages that are not real', () => {
    const session = new GroupSession(arenaGame(config([0, 0, 1])), 3, 1, () => {}, [2]);
    for (const junk of [
      '',
      'hello',
      'null',
      '[]',
      '{"k":"i","p":0,"f":-5,"v":[1]}',
      '{"k":"i","p":0,"f":0,"v":"x"}',
      '{"k":"i","p":0,"f":0,"v":[1.5]}',
      '{"k":"i","p":2,"f":0,"v":[1]}',
      '{"k":"i","p":9,"f":0,"v":[1]}',
      '{"k":"i","p":0,"f":99999999,"v":[1]}',
      `{"k":"i","p":0,"f":0,"v":[${new Array(200).fill(1).join(',')}]}`,
      '{"k":"h","p":0,"f":7,"h":1}',
      '{"k":"h","p":0,"f":30,"h":"x"}',
    ]) {
      expect(() => session.receive(junk)).not.toThrow();
    }
    session.update(0);
    expect(session.desynced).toBe(false);
  });

  it('refuses a game with a wrong number of players', () => {
    const game = arenaGame(config([0, 0]));
    expect(() => new GroupSession(game, 1, 0, () => {})).toThrow();
    expect(() => new GroupSession(game, 5, 0, () => {})).toThrow();
    expect(() => new GroupSession(game, 2, 2, () => {})).toThrow();
    expect(() => new GroupSession(game, 3, 0, () => {}, [0])).toThrow();
  });
});
