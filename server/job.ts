// A "fighter from a photo" job on the forge server, and what can run it.

import { CLIPS, STEPS, type ClipKey, type ClipMeta, type JobView, type StepKey } from '../src/forge/job';
import type { ClipWords } from '../src/forge/prompts';

/** An error with a message that is written for the player. */
export class ForgeError extends Error {}

/** What the video model needs to film this fighter: its start picture, the words, and its height in strip pixels. */
export interface FilmKit {
  start: Buffer;
  words: ClipWords;
  height: number;
}

/** A job: what the game sees, and the strips that are ready. */
export class Job {
  readonly view: JobView;
  readonly strips = new Map<ClipKey, Buffer>();
  /** PipeFX credits that the job used until now. For the log of the server. */
  spent = 0;
  /** There when the fighter can be filmed (again). */
  kit: FilmKit | null = null;
  /** Clips that show a take with a hard fault while a second take is made. They are not good enough to keep. */
  readonly unsure = new Set<ClipKey>();

  constructor(id: string, name: string, readonly author: string, test: boolean, readonly made = Date.now()) {
    this.view = {
      id,
      state: 'working',
      error: null,
      note: null,
      again: null,
      name,
      test,
      steps: STEPS.map((s) => ({ key: s.key, label: s.label, state: 'wait' })),
      story: null,
      character: null,
      changes: [],
      picture: null,
      px: 3,
      clips: CLIPS.map((c) => ({ key: c.key, label: c.label, state: 'wait', meta: null, take: 0 })),
    };
  }

  step(key: StepKey, state: 'wait' | 'work' | 'done'): void {
    const step = this.view.steps.find((s) => s.key === key);
    if (step) step.state = state;
  }

  clip(key: ClipKey, state: 'wait' | 'work' | 'done' | 'skip', meta: ClipMeta | null = null, strip: Buffer | null = null): void {
    const clip = this.view.clips.find((c) => c.key === key);
    if (!clip) return;
    clip.state = state;
    // A clip that is filmed again keeps its first strip until the second take is here.
    if (state === 'work') return;
    clip.meta = meta;
    if (strip) {
      if (this.strips.get(key) !== strip) clip.take++;
      this.strips.set(key, strip);
    } else this.strips.delete(key);
  }
}

/** Something that can make a fighter. `run` fills the job and throws with a message for the player. */
export interface Provider {
  /** True when no model runs. */
  test: boolean;
  /** About how much one fighter costs, in PipeFX credits, and how long it takes. */
  credits: number;
  minutes: number;
  /** The same for a fighter with no video clips (the look and the puppet parts only). */
  puppet: { credits: number; minutes: number };
  /** Why this provider cannot work now, for the player, or null when it can. */
  problem?(): string | null;
  /** How long a job is kept, in milliseconds. Two hours when it is not given. */
  life?: number;
  /**
   * Make the fighter. `clips` lists the actions to film: with no list, all of
   * them; with an empty list, none (the arena needs only the look and the
   * puppet parts). The actions that are not filmed are 'skip' from the start.
   */
  run(job: Job, photo: string, clips?: readonly ClipKey[]): Promise<void>;
  /** Film the actions that are missing (`view.again`) one more time: all of them, or only the ones in `only`. */
  again?(job: Job, only?: readonly ClipKey[]): Promise<void>;
  /** The jobs that were kept from an earlier run of the server. */
  load?(): Job[];
  /** A job is too old: throw away what was kept of it. */
  forget?(job: Job): void;
}
