// Rollback netcode for a group of 2 to 4 players. It works like rollback.ts
// (read that first), but every player has their own buttons.
//
// The players form a star. Player 0 is the host. Each friend has one link,
// to the host. The host passes each friend's buttons on to the other
// friends, so every computer gets every player's buttons.
//
// Computer fighters need no buttons from the network: they think inside the
// game itself, so every computer plays them the same way.
//
// To find mistakes, every computer makes a fingerprint (a hash) of the sure
// game every 30 frames. Friends send theirs to the host. The host compares
// each one with its own, and sends its own to every friend, who compare it
// with theirs. If two fingerprints are different, `desynced` turns true.

/** A game that a group session can run. It must give the same result for the same buttons. */
export interface RollbackGame<S, E> {
  create(): S;
  clone(s: S): S;
  step(s: S, inputs: number[], events?: E[]): void;
  hash(s: S): number;
}

/** Frames between pressing a button and it taking effect. */
export const INPUT_DELAY = 2;
/** Most frames the game may run ahead of what it is sure about. */
export const MAX_PREDICTION = 14;
/** How many recent frames of buttons go in every message, in case one is lost. */
const RESEND = 24;
/** How often the players compare fingerprints of the game, in frames. */
export const HASH_EVERY = 30;
/** Most values in one button message. */
const MAX_VALUES = 64;
/**
 * Buttons for a frame this far past the sure frame are refused. An honest
 * player can never get this far ahead, because everyone waits for everyone.
 */
const WINDOW = 128;
/** Fingerprints older than this many frames are forgotten. */
const HASH_KEEP = 20 * HASH_EVERY;

/**
 * Send a message.
 * @param to the player to send it to. A friend always sends to the host (0).
 */
export type GroupSend = (data: string, to: number) => void;

export class GroupSession<S, E> {
  /** The game as everybody is sure it happened. */
  private confirmed: S;
  private sureFrame = 0;
  /** The game as shown on screen, including guesses. */
  private predicted: S;
  /** How many frames this player has played. */
  private frame = 0;
  /** Buttons by player and frame. Only frames that are not sure yet (and recent own ones) are kept. */
  private inputs: Map<number, number>[];
  /** The oldest own frame still kept. */
  private ownLow = 0;
  /** The last sure buttons of each player. Until new ones arrive, the guess is that they still hold them. */
  private lastSure: number[];
  /** The newest frame each player has sent buttons for. */
  private newest: number[];
  /** How far ahead each player says they are. */
  private advantage: number[];
  /** What was guessed for each player's buttons, by frame. */
  private guessed: Map<number, number>[];
  /** The players who send buttons over the network: people, but not this one. */
  private remotes: number[];
  private isRemote: boolean[];
  private myHashes = new Map<number, number>();
  /** Fingerprints from others that came before this player's own, by frame and then by player. */
  private theirHashes = new Map<number, Map<number, number>>();
  private skipCounter = 0;
  private emittedUpTo = 0;

  /** True while the game waits for another player's buttons. */
  stalled = false;
  /** True if the players disagree about the game. This should never happen. */
  desynced = false;
  /** How many times a wrong guess was corrected. */
  rollbacks = 0;

  /**
   * @param players how many fighters, 2 to 4 (people and computers together)
   * @param localPlayer the fighter this computer plays. 0 is the host.
   * @param send sends a message to one player (see GroupSend)
   * @param computers the fighters the computer plays. They send no buttons.
   */
  constructor(
    private game: RollbackGame<S, E>,
    readonly players: number,
    readonly localPlayer: number,
    private send: GroupSend,
    computers: readonly number[] = [],
  ) {
    if (!Number.isInteger(players) || players < 2 || players > 4) {
      throw new Error('a group game needs 2 to 4 players');
    }
    if (!Number.isInteger(localPlayer) || localPlayer < 0 || localPlayer >= players) {
      throw new Error('the local player is not in the game');
    }
    if (computers.includes(0) || computers.includes(localPlayer)) {
      throw new Error('the host and the local player must be people');
    }
    this.isRemote = Array.from({ length: players }, (_, p) => p !== localPlayer && !computers.includes(p));
    this.remotes = [];
    this.isRemote.forEach((remote, p) => {
      if (remote) this.remotes.push(p);
    });
    this.inputs = Array.from({ length: players }, () => new Map<number, number>());
    this.guessed = Array.from({ length: players }, () => new Map<number, number>());
    this.lastSure = new Array<number>(players).fill(0);
    this.newest = new Array<number>(players).fill(-1);
    this.advantage = new Array<number>(players).fill(0);
    this.confirmed = game.create();
    this.predicted = game.clone(this.confirmed);
    for (let f = 0; f < INPUT_DELAY; f++) this.inputs[localPlayer].set(f, 0);
  }

  /** The state to draw. */
  get state(): S {
    return this.predicted;
  }

  /** The state everybody is sure about. */
  get confirmedState(): S {
    return this.confirmed;
  }

  /** How many frames are sure. */
  get confirmedFrame(): number {
    return this.sureFrame;
  }

  /** How many frames this player has played. */
  get currentFrame(): number {
    return this.frame;
  }

  private get isHost(): boolean {
    return this.localPlayer === 0;
  }

  /** The players this one sends its own messages to. */
  private targets(): number[] {
    return this.isHost ? this.remotes : [0];
  }

  /**
   * Handle a message from the network.
   * @param from the player whose link it came on. The host must give it: a
   *   friend may only speak for itself. A friend can leave it out, because
   *   all its messages come from the host.
   */
  receive(data: string, from = 0): void {
    let msg: unknown;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
    const m = msg as Record<string, unknown>;
    const p = m.p;
    if (typeof p !== 'number' || !Number.isInteger(p) || p < 0 || p >= this.players || !this.isRemote[p]) return;
    // The host only takes a friend's word about that friend.
    if (this.isHost && p !== from) return;
    if (m.k === 'i') this.takeInputs(p, m);
    else if (m.k === 'h') this.takeHash(p, m);
  }

  private takeInputs(p: number, m: Record<string, unknown>): void {
    const first = m.f;
    const values = m.v;
    if (typeof first !== 'number' || !Number.isInteger(first) || first < 0) return;
    if (!Array.isArray(values) || values.length === 0 || values.length > MAX_VALUES) return;
    if (!values.every((v) => typeof v === 'number' && Number.isInteger(v))) return;
    const clean = (values as number[]).map((v) => v & 255);
    clean.forEach((value, i) => {
      const f = first + i;
      if (f < this.sureFrame || f >= this.sureFrame + WINDOW || this.inputs[p].has(f)) return;
      this.inputs[p].set(f, value);
      if (f > this.newest[p]) this.newest[p] = f;
    });
    const a = m.a;
    const advantage = typeof a === 'number' && Number.isFinite(a) ? Math.max(-WINDOW, Math.min(WINDOW, Math.trunc(a))) : 0;
    this.advantage[p] = advantage;
    // The host passes a friend's buttons on to the other friends.
    if (this.isHost) {
      const relay = JSON.stringify({ k: 'i', p, f: first, v: clean, a: advantage });
      for (const q of this.remotes) if (q !== p) this.send(relay, q);
    }
  }

  private takeHash(p: number, m: Record<string, unknown>): void {
    // A friend only compares with the host. The host compares with everyone.
    if (!this.isHost && p !== 0) return;
    const f = m.f;
    const h = m.h;
    if (typeof f !== 'number' || !Number.isInteger(f) || f <= 0 || f % HASH_EVERY !== 0) return;
    if (typeof h !== 'number' || !Number.isInteger(h)) return;
    if (f < this.sureFrame - HASH_KEEP || f > this.sureFrame + WINDOW) return;
    const mine = this.myHashes.get(f);
    if (mine !== undefined) {
      if (mine !== h) this.desynced = true;
      return;
    }
    let waiting = this.theirHashes.get(f);
    if (!waiting) {
      waiting = new Map();
      this.theirHashes.set(f, waiting);
    }
    waiting.set(p, h);
  }

  /** Make this player's fingerprint for a sure frame, compare and send it. */
  private makeHash(frame: number): void {
    const hash = this.game.hash(this.confirmed);
    this.myHashes.set(frame, hash);
    const waiting = this.theirHashes.get(frame);
    if (waiting) {
      for (const theirs of waiting.values()) if (theirs !== hash) this.desynced = true;
      this.theirHashes.delete(frame);
    }
    const message = JSON.stringify({ k: 'h', p: this.localPlayer, f: frame, h: hash });
    for (const q of this.targets()) this.send(message, q);
    // Forget old fingerprints.
    for (const f of this.myHashes.keys()) if (f < frame - HASH_KEEP) this.myHashes.delete(f);
    for (const f of this.theirHashes.keys()) if (f < frame - HASH_KEEP) this.theirHashes.delete(f);
  }

  private allKnown(frame: number): boolean {
    return this.remotes.every((p) => this.inputs[p].has(frame));
  }

  /**
   * Play one frame.
   * @param localInput the buttons this player is holding now
   * @param events if given, sounds and effects for newly played frames
   */
  update(localInput: number, events?: E[]): void {
    // How far this player is ahead of each other one. If this one is
    // clearly ahead of someone, it waits a frame now and then so they meet.
    let worst = 0;
    let ahead = 0;
    this.remotes.forEach((p, i) => {
      const mine = this.frame - (this.newest[p] - INPUT_DELAY);
      worst = i === 0 ? mine : Math.max(worst, mine);
      ahead = i === 0 ? mine - this.advantage[p] : Math.max(ahead, mine - this.advantage[p]);
    });
    let advance = true;
    if (ahead > 2 && ++this.skipCounter >= 6) {
      this.skipCounter = 0;
      advance = false;
    }
    this.stalled = this.frame - this.sureFrame >= MAX_PREDICTION;
    if (this.stalled) advance = false;

    const own = this.inputs[this.localPlayer];
    if (advance) {
      own.set(this.frame + INPUT_DELAY, localInput & 255);
      this.frame++;
    }

    // Send recent buttons every frame, so a lost message does no harm.
    const newest = this.frame + INPUT_DELAY - 1;
    const from = Math.max(0, newest - RESEND + 1);
    const values: number[] = [];
    for (let f = from; f <= newest; f++) values.push(own.get(f) ?? 0);
    const message = JSON.stringify({ k: 'i', p: this.localPlayer, f: from, v: values, a: worst });
    for (const q of this.targets()) this.send(message, q);

    // Move the sure state forward over every frame where all buttons are known.
    while (this.sureFrame < this.frame && this.allKnown(this.sureFrame)) {
      const f = this.sureFrame;
      const buttons = new Array<number>(this.players).fill(0);
      buttons[this.localPlayer] = own.get(f) ?? 0;
      let wrong = false;
      for (const p of this.remotes) {
        const real = this.inputs[p].get(f)!;
        buttons[p] = real;
        // A guess that turns out wrong is what makes the picture jump back.
        const guess = this.guessed[p].get(f);
        if (guess !== undefined && guess !== real) wrong = true;
        this.guessed[p].delete(f);
        this.inputs[p].delete(f);
        this.lastSure[p] = real;
      }
      if (wrong) this.rollbacks++;
      this.game.step(this.confirmed, buttons);
      this.sureFrame++;
      if (this.sureFrame % HASH_EVERY === 0) this.makeHash(this.sureFrame);
    }

    // Forget own buttons that are sure and too old to send again.
    const keepFrom = Math.min(this.sureFrame, from);
    while (this.ownLow < keepFrom) own.delete(this.ownLow++);

    // Replay from the sure state to now, guessing the buttons not yet received.
    this.predicted = this.game.clone(this.confirmed);
    const guess = this.lastSure.slice();
    for (let f = this.sureFrame; f < this.frame; f++) {
      const buttons = new Array<number>(this.players).fill(0);
      buttons[this.localPlayer] = own.get(f) ?? 0;
      for (const p of this.remotes) {
        const real = this.inputs[p].get(f);
        if (real !== undefined) guess[p] = real;
        else this.guessed[p].set(f, guess[p]);
        buttons[p] = guess[p];
      }
      const fresh = f >= this.emittedUpTo;
      this.game.step(this.predicted, buttons, fresh ? events : undefined);
    }
    this.emittedUpTo = Math.max(this.emittedUpTo, this.frame);
  }
}
