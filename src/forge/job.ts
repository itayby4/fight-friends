// What a "fighter from a photo" job looks like, for the forge server and for
// the game. The server does the work in steps and the game shows them, so
// both must use the same names.

/** The big steps of a job, in order. */
export const STEPS = [
  { key: 'look', label: 'Look at your photo and write your attacks' },
  { key: 'body', label: 'Draw your body as pixel art' },
  { key: 'pose', label: 'Stand your fighter up for the camera' },
  { key: 'film', label: 'Film your moves' },
  { key: 'cut', label: 'Check the moves and film bad ones again' },
] as const;
export type StepKey = (typeof STEPS)[number]['key'];

/**
 * Every action a fighter is filmed in, in the order the game shows them.
 * `attack` is the name of the attack in the character file, for the actions
 * that are attacks: the model gives each of them a funny name.
 */
export const CLIPS = [
  { key: 'idle', label: 'Stand' },
  { key: 'run', label: 'Run' },
  { key: 'jump', label: 'Jump' },
  { key: 'neutral', label: 'Quick', attack: 'neutral' },
  { key: 'side', label: 'Side', attack: 'side' },
  { key: 'up', label: 'Up', attack: 'up' },
  { key: 'down', label: 'Low', attack: 'down' },
  { key: 'dash', label: 'Dash', attack: 'dash' },
  { key: 'air', label: 'Air', attack: 'air' },
  { key: 'airUp', label: 'Air up', attack: 'airUp' },
  { key: 'airDown', label: 'Air down', attack: 'airDown' },
  { key: 'special', label: 'Special', attack: 'special' },
  { key: 'super', label: 'Super' },
  { key: 'shield', label: 'Shield' },
  { key: 'grab', label: 'Grab' },
  { key: 'hurt', label: 'Get hit' },
  { key: 'ledge', label: 'Hang on' },
] as const;
export type ClipKey = (typeof CLIPS)[number]['key'];

/** `skip`: the action could not be filmed well. The game then shows another action in its place. */
export type WorkState = 'wait' | 'work' | 'done' | 'skip';

/** One clip of anim.json: the size of a frame, where the feet are, and how many frames. */
export interface ClipMeta {
  w: number;
  h: number;
  ax: number;
  ay: number;
  n: number;
  loop?: boolean;
  fps?: number;
  a?: number;
  b?: number;
  apex?: number;
  hang?: boolean;
}

/** What the server tells the game about a job. It holds no pictures of the clips, only where to get them. */
export interface JobView {
  id: string;
  state: 'working' | 'done' | 'failed';
  /** For the player, when the job failed. */
  error: string | null;
  /** For the player, when the job is done but not everything was made. */
  note: string | null;
  /** There when actions are missing and the server can film them again: how many, and about how many credits. */
  again: { clips: number; credits: number } | null;
  name: string;
  /** True when no model ran: every photo gives the same test fighter. */
  test: boolean;
  steps: { key: StepKey; label: string; state: Exclude<WorkState, 'skip'> }[];
  /** Ready after the first step. */
  story: { idea: string; strongAt: string; weakAt: string; moveNames: Record<string, string> } | null;
  /** The character file, already fair. Ready after the first step. */
  character: Record<string, unknown> | null;
  /** What the fairness repair changed. */
  changes: string[];
  /** The parts picture, as a data address. Ready after the second step. */
  picture: string | null;
  /** Strip pixels per game pixel, for all clips. */
  px: number;
  /**
   * `meta` is there when the clip is done; its strip is at /fighters/<id>/clips/<key>.
   * `take` counts the strips of this clip: a second take replaces the first.
   */
  clips: { key: ClipKey; label: string; state: WorkState; meta: ClipMeta | null; take: number }[];
}

/** What the server says about itself. */
export interface ForgeInfo {
  name: string;
  /** "off" when the server cannot make a fighter. */
  mode: string;
  test: boolean;
  /** About how much one fighter costs, in PipeFX credits, and how long it takes. */
  credits: number;
  minutes: number;
  /**
   * The same for a fighter with no video clips: only the look and the puppet
   * parts (the steps before the videos). The arena needs no more. The clips
   * can be filmed later. Not there on an older server.
   */
  puppet?: { credits: number; minutes: number };
}
