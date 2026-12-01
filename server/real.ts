// The real way to make a fighter from a photo: paid models of PipeFX Cloud,
// and the animation tools in scripts/anim.
//
//   look   A model that can see writes a draft: stats, attacks, a story, and
//          words for the picture models. `fitCharacter` makes the draft fair.
//   body   An image model draws the six body parts, with the photo as its
//          reference.
//   pose   An image model puts the parts together into one standing fighter.
//          That picture, small on a flat colour, is the start of every video.
//   film   A video model films the fighter in each action, some at a time.
//          Every clip is cut into a strip of frames as soon as it is here.
//   cut    Clips that look wrong are filmed one more time.
//
// No person looks at a clip, so numbers do it (see `judge`). A clip that is
// still bad after its second take is left out: the game then shows another
// action in its place, and the player can ask to film the missing actions
// again (`again`).
//
// Each fighter is kept in a folder on disk (its file, its pictures and its
// strips, never the photo), so a fighter that was paid for is still there
// after the server starts again.

import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fitCharacter } from '../src/forge/fit';
import { CLIPS, type ClipKey, type ClipMeta, type JobView } from '../src/forge/job';
import {
  PhotoError,
  clipPrompt,
  designInstructions,
  parseDesign,
  partsSheetPrompt,
  standPrompt,
  type ClipWords,
  type FlatColour,
  type PhotoDesign,
} from '../src/forge/prompts';
import { CloudError, explain, type Cloud } from './cloud';
import { ForgeError, Job, type Provider } from './job';

/** The numbers of the check of one clip (see cutClip in scripts/anim/clip-cutter.mjs). */
export interface CutReport {
  frames: number;
  action: number;
  edge: number;
  dirty: number;
  endHeight: number;
  endAway: number;
  endTurned: number;
  airborne: boolean | null;
  strange: number;
}

/** The picture and video work that needs ffmpeg. Tests give fake ones. */
export interface Tools {
  /** Clean the parts sheet. `background` is the flat colour to film this fighter on. */
  sheet(picture: Buffer, dir: string): Promise<{ png: Buffer; parts: number; background: FlatColour }>;
  /** Make the start picture of the videos from the picture of the standing fighter. */
  frame(picture: Buffer, dir: string, background: FlatColour): Promise<Buffer>;
  /** Cut one video into a strip. `height` is the height of the fighter in strip pixels. */
  cut(video: Buffer, key: ClipKey, height: number, dir: string, take: number): Promise<{ strip: Buffer; meta: ClipMeta; report: CutReport }>;
}

const SCRIPTS = fileURLToPath(new URL('../scripts/anim/', import.meta.url));

function node(script: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [join(SCRIPTS, script), ...args], { maxBuffer: 1 << 24, timeout: 180_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr || error.message).trim().slice(0, 300)));
      else resolve(stdout);
    });
  });
}

/** The tools as they really are: the scripts in scripts/anim, each run as its own process. */
export function ffmpegTools(): Tools {
  return {
    async sheet(picture, dir) {
      const from = join(dir, 'sheet-in');
      const to = join(dir, 'sheet.png');
      await writeFile(from, picture);
      const said = JSON.parse(await node('start-frame.mjs', ['sheet', from, to])) as { parts: number; background: FlatColour };
      return { png: await readFile(to), parts: said.parts, background: said.background };
    },
    async frame(picture, dir, background) {
      const from = join(dir, 'standing-in');
      const to = join(dir, 'start.png');
      await writeFile(from, picture);
      await node('start-frame.mjs', ['frame', from, to, background]);
      return readFile(to);
    },
    async cut(video, key, height, dir, take) {
      const from = join(dir, `${key}-${take}.mp4`);
      const to = join(dir, `${key}-${take}.png`);
      await writeFile(from, video);
      const said = JSON.parse(await node('cut-one.mjs', [from, key, String(height), to])) as { meta: ClipMeta; report: CutReport };
      return { strip: await readFile(to), meta: said.meta, report: said.report };
    },
  };
}

const HOLDS: readonly ClipKey[] = ['shield', 'ledge'];
const LOOPS: readonly ClipKey[] = ['idle', 'run'];
const IN_AIR: readonly ClipKey[] = ['jump', 'air', 'airUp', 'airDown'];

/** One thing that is wrong with a clip. A `hard` fault makes the clip unusable. */
export interface Fault {
  what: string;
  hard: boolean;
}

/**
 * What is wrong with a clip. An empty list is a good clip. A clip with a
 * fault gets a second take. After that, a clip with a hard fault is left
 * out, and a clip with only soft faults is used.
 *
 * The limits are first values. Scrapper, Vendo and Itay were checked by a
 * person, and their kept clips have `strange` up to 3.
 */
export function judge(key: ClipKey, meta: ClipMeta, report: CutReport): Fault[] {
  const faults: Fault[] = [];
  const hard = (what: string): number => faults.push({ what, hard: true });
  const soft = (what: string): number => faults.push({ what, hard: false });
  const hold = HOLDS.includes(key);
  const loop = LOOPS.includes(key);
  if (meta.n < (loop ? 4 : 2)) hard('too few frames');
  if (report.edge > 0.25) hard('the fighter leaves the picture');
  // With the arms over the head a fighter is much taller, so the hang has its own limit.
  if (report.endHeight > (key === 'ledge' ? 2.2 : 1.6)) hard('the camera zooms in');
  // A hold ends in its pose, so only the other clips must end as they began.
  else if (!hold && !loop && (report.endHeight < 0.75 || report.endHeight > 1.3)) soft('the size changes');
  if (!hold && report.endAway > 0.6 && report.endTurned < 0.6) hard('the fighter turns around');
  if (key === 'jump' && report.airborne !== true) hard('no jump');
  else if (IN_AIR.includes(key) && report.airborne === false) soft('the attack stays on the ground');
  if (key !== 'idle' && report.action < 0.12) hard('nothing happens');
  if (report.dirty > 0.5 || report.strange > 4) soft('effects on the fighter');
  return faults;
}

/** A number to compare two takes: lower is better. */
const badness = (faults: Fault[]): number => faults.reduce((sum, f) => sum + (f.hard ? 10 : 1), 0);

export interface RealOptions {
  cloud: Cloud;
  tools: Tools;
  /** The folder that keeps the fighters. Each fighter has its own folder in it. */
  store: string;
  /** Model ids of PipeFX Cloud. */
  lookModel?: string;
  imageModel?: string;
  videoModel?: string;
  /** How many clips are filmed at the same time. */
  parallel?: number;
  /** How many clips can get a second take, each time a fighter is filmed. */
  retakes?: number;
  /** Film only these actions (for a cheap test). The game shows another action for the others. */
  only?: readonly ClipKey[];
  /** Keep the videos and the work pictures of each fighter too. */
  keep?: boolean;
  /** Do not compare the credits of the account with the price before the start. */
  skipBalance?: boolean;
  /** Why the provider cannot work, when it cannot. */
  problem?: string | null;
  log?: (line: string) => void;
}

/** Credits for one clip (4 seconds of Seedance 2 Mini at 480p), and for the three small calls together. */
const CLIP_CREDITS = 4;
const SMALL_CREDITS = 5;
/** A fighter stays on the server for a week. */
const LIFE_MS = 7 * 24 * 60 * 60 * 1000;
const STOPPED = 'The forge stopped while it made this fighter.';

const dataUrl = (png: Buffer): string => `data:image/png;base64,${png.toString('base64')}`;
const moves = (n: number): string => (n === 1 ? '1 move' : `${n} moves`);

export function cloudProvider(options: RealOptions): Provider {
  const { cloud, tools, store } = options;
  const lookModel = options.lookModel ?? 'claude-sonnet-5-5';
  const imageModel = options.imageModel ?? 'gpt-image-2.6-sunburst';
  const videoModel = options.videoModel ?? 'seedance-2-mini-480p-i2v';
  const parallel = Math.max(1, Math.min(6, options.parallel ?? 4));
  const retakes = Math.max(0, options.retakes ?? 4);
  const keys = CLIPS.map((c) => c.key).filter((key) => !options.only || options.only.includes(key));
  const price = SMALL_CREDITS + keys.length * CLIP_CREDITS;
  const log = options.log ?? ((line: string) => console.log(line));

  const folder = (job: Job): string => join(store, job.view.id);
  const stripFile = (job: Job, key: ClipKey): string => join(folder(job), `strip-${key}.png`);

  /** The actions of this fighter that are not filmed and that this server films. */
  const missing = (job: Job): ClipKey[] =>
    job.kit ? job.view.clips.filter((c) => c.state === 'skip' && keys.includes(c.key)).map((c) => c.key) : [];

  const setAgain = (job: Job): void => {
    const n = missing(job).length;
    job.view.again = n > 0 ? { clips: n, credits: n * CLIP_CREDITS } : null;
  };

  /** Write the fighter to its folder. A disk that says no must not stop a fighter. */
  const save = (job: Job): void => {
    try {
      mkdirSync(folder(job), { recursive: true });
      const start = join(folder(job), 'kit-start.png');
      if (job.kit && !existsSync(start)) writeFileSync(start, job.kit.start);
      for (const clip of job.view.clips) {
        const strip = job.strips.get(clip.key);
        if (strip) writeFileSync(stripFile(job, clip.key), strip);
        else rmSync(stripFile(job, clip.key), { force: true });
      }
      const file = { view: job.view, author: job.author, spent: job.spent, made: job.made, words: job.kit?.words ?? null, height: job.kit?.height ?? 0, unsure: [...job.unsure] };
      writeFileSync(join(folder(job), 'job.json'), JSON.stringify(file));
    } catch (e) {
      log(`[${job.view.id}] cannot be saved: ${e instanceof Error ? e.message : e}`);
    }
  };

  /** Throw away the videos and the work pictures. The fighter itself stays. */
  const tidy = (job: Job): void => {
    if (options.keep) return;
    try {
      for (const name of readdirSync(folder(job))) {
        if (name !== 'job.json' && name !== 'kit-start.png' && !name.startsWith('strip-')) rmSync(join(folder(job), name), { force: true });
      }
    } catch {
      // Nothing to tidy.
    }
  };

  const enough = async (cost: number): Promise<void> => {
    if (options.skipBalance) return;
    const have = await cloud.balance();
    if (have !== null && have < cost) throw new ForgeError(`This costs about ${cost} PipeFX credits. The account has ${Math.floor(have)}.`);
  };

  const pay = <T>(job: Job, paid: { value: T; credits: number }): T => {
    job.spent += paid.credits;
    return paid.value;
  };

  /** The steps before the videos: the fighter, its body parts and its start picture. */
  async function prepare(job: Job, photo: string): Promise<void> {
    const tag = `[${job.view.id}]`;
    const dir = folder(job);

    // ── look ──
    job.step('look', 'work');
    let design: PhotoDesign | null = null;
    for (let attempt = 0; !design; attempt++) {
      const answer = pay(job, await cloud.look(lookModel, designInstructions(job.view.name), photo));
      try {
        design = parseDesign(answer);
      } catch (e) {
        // The model said why the photo cannot be used: tell the player. An answer that cannot be read gets one more try.
        if (e instanceof PhotoError && !/could not be made/.test(e.message)) throw new ForgeError(e.message);
        if (attempt >= 1) throw new ForgeError('The fighter could not be made from this photo. Try again, or try another photo.');
      }
    }
    const fit = fitCharacter({ ...design.character, name: job.view.name, author: job.author }, job.view.name, job.author);
    job.view.character = fit.raw;
    job.view.changes = fit.changes;
    job.view.story = design.story;
    job.step('look', 'done');

    // ── body ──
    job.step('body', 'work');
    let rawSheet: Buffer = Buffer.alloc(0);
    let sheet: Awaited<ReturnType<Tools['sheet']>> | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const picture = pay(job, await cloud.media({ model: imageModel, prompt: partsSheetPrompt(job.view.name, design.sheet), imageRefs: [photo], aspectRatio: '1:1' }));
      let cleaned: Awaited<ReturnType<Tools['sheet']>>;
      try {
        cleaned = await tools.sheet(picture, dir);
      } catch (e) {
        log(`${tag} parts sheet, take ${attempt + 1}: ${e instanceof Error ? e.message : e}`);
        continue;
      }
      // The game needs six parts. A sheet with another number is kept only when no better one comes.
      if (!sheet || cleaned.parts === 6) {
        sheet = cleaned;
        rawSheet = picture;
      }
      if (cleaned.parts === 6) break;
      log(`${tag} parts sheet, take ${attempt + 1}: ${cleaned.parts} parts`);
    }
    if (!sheet) throw new ForgeError('The body of the fighter could not be drawn. Try again.');
    job.view.picture = dataUrl(sheet.png);
    job.step('body', 'done');

    // ── pose ──
    job.step('pose', 'work');
    const background = sheet.background;
    let start: Buffer | null = null;
    for (let attempt = 0; attempt < 2 && !start; attempt++) {
      const standing = pay(job, await cloud.media({ model: imageModel, prompt: standPrompt(job.view.name, design.sheet, background), imageRefs: [dataUrl(rawSheet)], aspectRatio: '1:1' }));
      try {
        start = await tools.frame(standing, dir, background);
      } catch (e) {
        log(`${tag} standing picture, take ${attempt + 1}: ${e instanceof Error ? e.message : e}`);
      }
    }
    if (!start) throw new ForgeError('The fighter could not be put together. Try again.');

    const character = fit.raw as { stats: { size: number }; moves?: Record<string, { style?: string }>; special?: { template?: string } };
    job.kit = {
      start,
      words: {
        acts: design.acts,
        styles: Object.fromEntries(Object.entries(character.moves ?? {}).map(([slot, move]) => [slot, move.style ?? ''])),
        special: character.special?.template ?? 'dash',
        background,
      },
      // The same height rule as scripts/anim/clip-cutter.mjs (targetHeight).
      height: Math.round((54 - character.stats.size) * 3 * 1.05),
    };
    job.view.px = 3;
    job.step('pose', 'done');
    save(job);
  }

  /** Film the actions of `list`, cut them, and film the bad ones one more time. It does not throw. */
  async function film(job: Job, list: ClipKey[]): Promise<void> {
    const tag = `[${job.view.id}]`;
    const dir = folder(job);
    const kit = job.kit!;
    const startUrl = dataUrl(kit.start);

    type Take = { strip: Buffer; meta: ClipMeta; faults: Fault[] };
    const takes = new Map<ClipKey, Take>();
    /** Set when PipeFX Cloud says a hard no (no credits, no sign-in): no more clips are asked for. */
    let stopped: unknown = null;
    /** Clips whose request the video model did not accept: the same request again gets the same no. */
    const refused = new Set<ClipKey>();

    const one = async (key: ClipKey, take: number): Promise<Take | null> => {
      const video = pay(
        job,
        // No "fixed camera" setting: Seedance 2 Mini refuses it for a clip that starts from a picture. The prompt asks for it.
        await cloud.media({ model: videoModel, prompt: clipPrompt(key, kit.words), imageRef: startUrl, duration: '4', resolution: '480p', aspectRatio: '1:1', generateAudio: false }),
      );
      try {
        const cut = await tools.cut(video, key, kit.height, dir, take);
        const faults = judge(key, cut.meta, cut.report);
        log(`${tag} ${key}, take ${take}: ${faults.length ? faults.map((f) => f.what).join(', ') : 'good'} ${JSON.stringify(cut.report)}`);
        return { strip: cut.strip, meta: cut.meta, faults };
      } catch (e) {
        log(`${tag} ${key}, take ${take}: cannot be cut (${e instanceof Error ? e.message : e})`);
        return null;
      }
    };

    const round = async (clips: ClipKey[], take: number): Promise<void> => {
      const queue = [...clips];
      const worker = async (): Promise<void> => {
        for (let key = queue.shift(); key; key = queue.shift()) {
          if (stopped) return;
          job.clip(key, 'work');
          try {
            const next = await one(key, take);
            const best = takes.get(key);
            if (next && (!best || badness(next.faults) < badness(best.faults))) takes.set(key, next);
          } catch (e) {
            log(`${tag} ${key}, take ${take}: ${e instanceof Error ? e.message : e}`);
            if (e instanceof CloudError) {
              if ([401, 402, 403].includes(e.status)) stopped = e;
              else if (e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429) refused.add(key);
            }
          }
          // Show what there is now. A clip with a fault is shown too: a second take can still replace it.
          const have = takes.get(key);
          if (have) job.clip(key, 'done', have.meta, have.strip);
          else job.clip(key, 'wait');
          // If the server stops now, a take with a hard fault must not stay as a good clip.
          if (have?.faults.some((f) => f.hard)) job.unsure.add(key);
          else job.unsure.delete(key);
          save(job);
        }
      };
      await Promise.all(Array.from({ length: parallel }, worker));
    };

    // ── film ──
    job.step('film', 'work');
    job.step('cut', 'wait');
    for (const key of list) job.clip(key, 'wait');
    await round(list, 1);
    job.step('film', 'done');

    // ── cut: a second take for the clips that need one ──
    job.step('cut', 'work');
    // The worst first: a clip that is not there, then hard faults, then soft ones.
    const need = (key: ClipKey): number => {
      const have = takes.get(key);
      return have ? badness(have.faults) : 1000;
    };
    const again = list
      .filter((key) => need(key) > 0 && !refused.has(key))
      .sort((x, y) => need(y) - need(x))
      .slice(0, retakes);
    if (again.length > 0 && !stopped) await round(again, 2);
    // What is still unusable is left out. The stand goes only when it has
    // no frames: without it the fighter has no video look at all.
    for (const key of list) {
      const have = takes.get(key);
      const usable = have && (key === 'idle' ? !have.faults.some((f) => f.what === 'too few frames') : !have.faults.some((f) => f.hard));
      if (!usable) job.clip(key, 'skip');
      job.unsure.delete(key);
    }
    job.step('cut', 'done');

    const made = list.filter((key) => takes.has(key) && job.view.clips.find((c) => c.key === key)?.state === 'done').length;
    const left = missing(job).length;
    const failed = list.length - made;
    if (left === 0) job.view.note = null;
    else if (stopped) job.view.note = `${explain(stopped).message} ${moves(left)} ${left === 1 ? 'is' : 'are'} not filmed. The game shows another move in ${left === 1 ? 'its' : 'their'} place.`;
    else if (failed > 0 && refused.size >= failed) job.view.note = `The video model did not accept the request, so ${moves(left)} ${left === 1 ? 'is' : 'are'} not filmed. No credits were used for ${left === 1 ? 'it' : 'them'}.`;
    else job.view.note = `${moves(left)} did not film well. The game shows another move in ${left === 1 ? 'its' : 'their'} place.`;
    setAgain(job);
    log(`${tag} filmed ${made} of ${list.length} clips, ${Math.round(job.spent)} credits until now`);
  }

  return {
    test: false,
    credits: price,
    // A clip takes about a minute and a half.
    minutes: Math.max(2, Math.round(2 + Math.ceil(keys.length / parallel) * 1.6)),
    // The look and the two pictures, with no video.
    puppet: { credits: SMALL_CREDITS, minutes: 2 },
    life: LIFE_MS,
    problem: () => options.problem ?? null,

    async run(job, photo, clips) {
      // The actions of this fighter: all that this server films, or only the ones asked for.
      const list = keys.filter((key) => !clips || clips.includes(key));
      for (const clip of job.view.clips) if (!list.includes(clip.key)) job.clip(clip.key, 'skip');
      mkdirSync(folder(job), { recursive: true });
      try {
        await enough(SMALL_CREDITS + list.length * CLIP_CREDITS);
        await prepare(job, photo);
      } catch (e) {
        // Nothing that is worth keeping was made.
        log(`[${job.view.id}] failed after ${Math.round(job.spent)} credits: ${e instanceof Error ? e.message : e}`);
        rmSync(folder(job), { recursive: true, force: true });
        throw explain(e);
      }
      // From here the fighter exists. A problem with the videos leaves moves out, but it does not lose the fighter.
      if (list.length > 0) await film(job, list);
      else {
        // A fighter for the arena: no video now. Its moves can be filmed later (`again`).
        setAgain(job);
        log(`[${job.view.id}] made with no clips, ${Math.round(job.spent)} credits`);
      }
      job.view.state = 'done';
      save(job);
      tidy(job);
    },

    async again(job, only) {
      const list = missing(job).filter((key) => !only || only.includes(key));
      if (list.length === 0) throw new ForgeError('This fighter has no moves to film.');
      await enough(list.length * CLIP_CREDITS);
      await film(job, list);
      job.view.state = 'done';
      save(job);
      tidy(job);
    },

    load() {
      const jobs: Job[] = [];
      let names: string[] = [];
      try {
        names = readdirSync(store);
      } catch {
        return jobs;
      }
      for (const name of names) {
        const dir = join(store, name);
        try {
          const file = join(dir, 'job.json');
          if (!existsSync(file)) continue;
          const saved = JSON.parse(readFileSync(file, 'utf8')) as { view: JobView; author: string; spent: number; made: number; words: ClipWords | null; height: number; unsure?: ClipKey[] };
          const made = Number(saved.made) || statSync(file).mtimeMs;
          const start = join(dir, 'kit-start.png');
          // Too old, or it stopped before there was a fighter: nothing to keep.
          if (Date.now() - made > LIFE_MS || saved.view.id !== name || !saved.words || !existsSync(start) || !saved.view.character) {
            rmSync(dir, { recursive: true, force: true });
            continue;
          }
          const job = new Job(name, saved.view.name, saved.author, false, made);
          Object.assign(job.view, saved.view, { test: false });
          job.spent = Number(saved.spent) || 0;
          job.kit = { start: readFileSync(start), words: saved.words, height: saved.height };
          const cut = job.view.state === 'working';
          for (const clip of job.view.clips) {
            const good = clip.state === 'done' && clip.meta && !(saved.unsure ?? []).includes(clip.key);
            const strip = good && existsSync(stripFile(job, clip.key)) ? readFileSync(stripFile(job, clip.key)) : null;
            if (strip) job.strips.set(clip.key, strip);
            else {
              clip.state = 'skip';
              clip.meta = null;
            }
          }
          if (cut) {
            for (const step of job.view.steps) step.state = 'done';
            job.view.state = 'done';
          }
          setAgain(job);
          if (cut) job.view.note = job.view.again ? `${STOPPED} You can film the missing moves again.` : null;
          jobs.push(job);
        } catch (e) {
          log(`The fighter in ${dir} cannot be read: ${e instanceof Error ? e.message : e}`);
        }
      }
      return jobs;
    },

    forget(job) {
      rmSync(folder(job), { recursive: true, force: true });
    },
  };
}
