// Rollback netcode. Two players each run the whole fight on their own
// computer and only send each other their buttons.
//
// Your own buttons take effect after a tiny fixed delay. The other player's
// buttons arrive late, so until they arrive the game guesses that they are
// still holding what they held last. When the real buttons arrive and the
// guess was wrong, the game goes back to the last moment it was sure about
// and replays forward with the right buttons. This works because the fight
// simulation always gives the same result for the same buttons.

import { cloneState, createState, hashState, step, type MatchConfig } from '../sim/sim';
import { Winner, type SimEvent, type SimState } from '../sim/types';

/** Frames between pressing a button and it taking effect. */
export const INPUT_DELAY = 2;
/** Most frames the game may run ahead of what it is sure about. */
export const MAX_PREDICTION = 14;
/** How many recent frames of buttons go in every message, in case one is lost. */
const RESEND = 24;
/** How often the two sides compare fingerprints of the fight, in frames. */
const HASH_EVERY = 30;

type Message =
  | { k: 'i'; f: number; v: number[]; a: number }
  | { k: 'h'; f: number; h: number };

export class RollbackSession {
  /** The fight as both sides are sure it happened. */
  private confirmed: SimState;
  private confirmedFrame = 0;
  /** The fight as shown on screen, including guesses. */
  private predicted: SimState;
  /** How many frames this side has played. */
  private frame = 0;
  private localInputs: number[] = [];
  private remoteInputs: (number | undefined)[] = [];
  /** The newest frame the other side has sent buttons for. */
  private remoteNewest = -1;
  /** How far ahead the other side says it is. */
  private remoteAdvantage = 0;
  private emittedUpTo = 0;
  private myHashes = new Map<number, number>();
  private theirHashes = new Map<number, number>();
  private skipCounter = 0;
  /** What was guessed for the other player's buttons, by frame. */
  private guessed: Record<number, number> = {};

  /** True while the game waits for the other player's buttons. */
  stalled = false;
  /** True if the two sides disagree about the fight. This should never happen. */
  desynced = false;
  /** How many times a wrong guess was corrected. */
  rollbacks = 0;

  constructor(
    private cfg: MatchConfig,
    private localPlayer: number,
    private send: (data: string) => void,
  ) {
    this.confirmed = createState(cfg);
    this.predicted = cloneState(this.confirmed);
    for (let f = 0; f < INPUT_DELAY; f++) this.localInputs[f] = 0;
  }

  /** The state to draw. */
  get state(): SimState {
    return this.predicted;
  }

  /** The match is over, and both sides agree on the result. */
  get finished(): boolean {
    return this.confirmed.winner !== Winner.None;
  }

  get confirmedState(): SimState {
    return this.confirmed;
  }

  get currentFrame(): number {
    return this.frame;
  }

  /** Handle a message from the other player. */
  receive(data: string): void {
    let msg: Message;
    try {
      msg = JSON.parse(data) as Message;
    } catch {
      return;
    }
    if (msg.k === 'i' && Array.isArray(msg.v) && Number.isInteger(msg.f) && msg.f >= 0) {
      for (let i = 0; i < msg.v.length && i < 64; i++) {
        const f = msg.f + i;
        const value = msg.v[i];
        if (this.remoteInputs[f] !== undefined || !Number.isInteger(value)) continue;
        this.remoteInputs[f] = value & 255;
        if (f > this.remoteNewest) this.remoteNewest = f;
      }
      if (Number.isFinite(msg.a)) this.remoteAdvantage = msg.a;
    } else if (msg.k === 'h' && Number.isInteger(msg.f)) {
      this.theirHashes.set(msg.f, msg.h);
      this.compareHashes(msg.f);
    }
  }

  private compareHashes(frame: number): void {
    const mine = this.myHashes.get(frame);
    const theirs = this.theirHashes.get(frame);
    if (mine === undefined || theirs === undefined) return;
    if (mine !== theirs) this.desynced = true;
    this.myHashes.delete(frame);
    this.theirHashes.delete(frame);
  }

  private inputsFor(frame: number, lastRemote: number): number[] {
    const local = this.localInputs[frame] ?? 0;
    const remote = this.remoteInputs[frame] ?? lastRemote;
    return this.localPlayer === 0 ? [local, remote] : [remote, local];
  }

  /**
   * Play one frame.
   * @param localInput the buttons this player is holding now
   * @param events if given, sounds and effects for newly played frames
   */
  update(localInput: number, events?: SimEvent[]): void {
    if (this.finished) return;

    // How far this side is ahead of the other. If both sides compare notes
    // and this one is clearly ahead, it waits a frame so they meet.
    const advantage = this.frame - (this.remoteNewest - INPUT_DELAY);
    const ahead = advantage - this.remoteAdvantage;
    let advance = true;
    if (ahead > 2 && ++this.skipCounter >= 6) {
      this.skipCounter = 0;
      advance = false;
    }
    this.stalled = this.frame - this.confirmedFrame >= MAX_PREDICTION;
    if (this.stalled) advance = false;

    if (advance) {
      this.localInputs[this.frame + INPUT_DELAY] = localInput & 255;
      this.frame++;
    }

    // Send recent buttons every frame, so a lost message does no harm.
    const newest = this.frame + INPUT_DELAY - 1;
    const from = Math.max(0, newest - RESEND + 1);
    const message: Message = {
      k: 'i',
      f: from,
      v: this.localInputs.slice(from, newest + 1),
      a: advantage,
    };
    this.send(JSON.stringify(message));

    // Move the sure state forward over every frame where both sides' buttons are known.
    while (
      this.confirmedFrame < this.frame &&
      this.remoteInputs[this.confirmedFrame] !== undefined &&
      this.confirmed.winner === Winner.None
    ) {
      // A guess that turns out wrong is what makes the picture jump back.
      const guess = this.guessed[this.confirmedFrame];
      if (guess !== undefined && guess !== this.remoteInputs[this.confirmedFrame]) this.rollbacks++;
      delete this.guessed[this.confirmedFrame];
      step(this.confirmed, this.inputsFor(this.confirmedFrame, 0), this.cfg);
      this.confirmedFrame++;
      if (this.confirmedFrame % HASH_EVERY === 0) {
        const hash = hashState(this.confirmed);
        this.myHashes.set(this.confirmedFrame, hash);
        this.send(JSON.stringify({ k: 'h', f: this.confirmedFrame, h: hash }));
        this.compareHashes(this.confirmedFrame);
      }
    }

    // Replay from the sure state to now, guessing the buttons not yet received.
    this.predicted = cloneState(this.confirmed);
    let lastRemote = this.confirmedFrame > 0 ? (this.remoteInputs[this.confirmedFrame - 1] ?? 0) : 0;
    for (let f = this.confirmedFrame; f < this.frame; f++) {
      if (this.remoteInputs[f] !== undefined) lastRemote = this.remoteInputs[f]!;
      else this.guessed[f] = lastRemote;
      const fresh = f >= this.emittedUpTo;
      step(this.predicted, this.inputsFor(f, lastRemote), this.cfg, fresh ? events : undefined);
    }
    this.emittedUpTo = Math.max(this.emittedUpTo, this.frame);
  }
}
