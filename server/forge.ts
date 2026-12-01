// The forge server for Fight Friends. It turns a photo of a player into a
// fighter: a fair character file, its own picture, and a strip of video
// frames for every action. That takes paid model calls and some minutes, and
// a browser cannot hold the keys of a paid model, so a server does it.
//
//   FORGE_MODE=mock npx tsx server/forge.ts      (listens on port 8788, or $PORT)
//
// A fighter is a job. The game starts it and then asks how it goes:
//
//   GET  /                          what this server can do
//   POST /fighters                  { name, author, photo, clips? }  ->  { id }
//                                   (clips: the actions to film; [] films none,
//                                   for an arena fighter: about 5 credits)
//   GET  /fighters/<id>             the steps, the story, the character, the picture, the clips
//   GET  /fighters/<id>/clips/<key> the strip of frames of one action, as a PNG
//   POST /fighters/<id>/film        film the moves that are missing one more time ({ clips: [...] } for some of them)
//
// Modes (FORGE_MODE):
//   mock    No model and no cost. Every photo gives a copy of the fighter
//           Vendo from the characters/ folder, step by step, in about twenty
//           seconds. For work on the game screens.
//   pipefx  The real thing (see real.ts). It uses the paid models of PipeFX
//           Cloud with the PipeFX sign-in of this computer, so each fighter
//           costs credits of that account: about 73, and about 10 minutes.
//           It needs ffmpeg. The server then listens only on this computer,
//           takes requests only from the game addresses in FORGE_ORIGINS
//           (http://localhost:5173 by default), and makes one fighter at a
//           time.
//
// Settings of the pipefx mode, all optional:
//   FORGE_ONLY=idle,side      film only these actions (a cheap test; "none" films nothing)
//   FORGE_PARALLEL=4          clips that are filmed at the same time
//   FORGE_RETAKES=4           clips that can get a second take
//   FORGE_DIR=<folder>        where the fighters are kept (~/.fight-friends-forge)
//   FORGE_KEEP=1              keep the videos and the work pictures too
//   FORGE_SKIP_BALANCE=1      do not check the credits before the start
//   FORGE_LOOK_MODEL, FORGE_IMAGE_MODEL, FORGE_VIDEO_MODEL
//   FORGE_PIPEFX_TOKEN        a PipeFX device token, in place of the desktop sign-in
//
// In the test mode jobs live in memory and vanish after two hours. In the
// pipefx mode each fighter is kept on disk for a week, so a fighter that was
// paid for is still there after the server starts again. The server never
// keeps a photo.

import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fitCharacter } from '../src/forge/fit';
import { CLIPS, type ClipKey, type ClipMeta, type ForgeInfo } from '../src/forge/job';
import { createCloud, readSignIn, type Cloud } from './cloud';
import { ForgeError, Job, type Provider } from './job';
import { cloudProvider, ffmpegTools, type Tools } from './real';

export { ForgeError } from './job';

const PORT = Number(process.env.PORT ?? 8788);
/** A phone photo as a data address. The game makes it small before it sends it. */
const MAX_BODY = 6 * 1024 * 1024;
const PHOTO = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const JOB_LIFE_MS = 2 * 60 * 60 * 1000;
const MAX_JOBS = 50;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The test mode. It plays the steps of a real job with a fighter that is
 * already in the repo, so the game screens can be built and shown at no cost.
 */
function mockProvider(speed: number): Provider {
  const folder = new URL('../characters/community/vendo/', import.meta.url);
  const file = (name: string): Promise<Buffer> => readFile(fileURLToPath(new URL(name, folder)));
  return {
    test: true,
    credits: 0,
    minutes: 0,
    puppet: { credits: 0, minutes: 0 },
    async run(job, _photo, clips) {
      const list = CLIPS.map((c) => c.key).filter((key) => !clips || clips.includes(key));
      for (const clip of job.view.clips) if (!list.includes(clip.key)) job.clip(clip.key, 'skip');
      job.step('look', 'work');
      await wait(2200 * speed);
      const draft = JSON.parse((await file('character.json')).toString('utf8')) as Record<string, unknown>;
      const fit = fitCharacter({ ...draft, name: job.view.name, author: job.author }, job.view.name, job.author);
      job.view.character = fit.raw;
      job.view.changes = fit.changes;
      job.view.story = {
        idea: 'A grumpy old vending machine robot. People kicked it for thirty years, and now it throws the cans back.',
        strongAt: 'heavy hits, hard to knock out',
        weakAt: 'slow feet and slow attacks',
        moveNames: {
          neutral: 'Coin Flap', side: 'Tip Over', up: 'Fizz Geyser', air: 'Fridge Drop', down: 'Coin Spill',
          dash: 'Cart Ram', airUp: 'Can Pop', airDown: 'Machine Drop', special: 'Soda Can',
        },
      };
      job.step('look', 'done');

      job.step('body', 'work');
      await wait(2600 * speed);
      job.view.picture = `data:image/png;base64,${(await file('parts.png')).toString('base64')}`;
      job.step('body', 'done');

      job.step('pose', 'work');
      await wait(1800 * speed);
      job.step('pose', 'done');
      // A fighter for the arena: no clips. The film steps stay undone.
      if (list.length === 0) return;

      // The clips are filmed three at a time, like a real job would do.
      job.step('film', 'work');
      const sheet = JSON.parse((await file('anim/anim.json')).toString('utf8')) as { px: number; clips: Record<string, ClipMeta> };
      job.view.px = sheet.px;
      const queue = [...list];
      const worker = async (): Promise<void> => {
        for (let key = queue.shift(); key; key = queue.shift()) {
          job.clip(key, 'work');
          await wait((1400 + Math.random() * 1400) * speed);
          job.clip(key, 'done', sheet.clips[key] ?? null, await file(`anim/${key}.png`));
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      job.step('film', 'done');

      job.step('cut', 'work');
      await wait(1500 * speed);
      job.step('cut', 'done');
    },
  };
}

function send(res: ServerResponse, status: number, body: unknown, origin = '*'): void {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function readText(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      // Too much: stop keeping it, but let the sender finish so they get a
      // proper "no" instead of a broken connection. Cut off real floods.
      if (size <= MAX_BODY) chunks.push(chunk);
      if (size > MAX_BODY * 4) req.destroy();
    });
    req.on('end', () => (size > MAX_BODY ? reject(new Error('too big')) : resolve(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', reject);
  });
}

function cleanName(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

export interface ForgeOptions {
  mode?: string;
  /** Makes the waits of the test mode longer or shorter (0 for none). */
  speed?: number;
  /** For tests of the pipefx mode: fakes in place of PipeFX Cloud and ffmpeg. */
  cloud?: Cloud;
  tools?: Tools;
  env?: NodeJS.ProcessEnv;
}

function realProvider(options: ForgeOptions, env: NodeJS.ProcessEnv): Provider {
  const signIn = options.cloud ? null : readSignIn(env);
  const cloud = options.cloud ?? (signIn ? createCloud(signIn) : null);
  const number = (name: string): number | undefined => (env[name] && Number.isFinite(Number(env[name])) ? Number(env[name]) : undefined);
  // "FORGE_ONLY=none" films nothing: a test of the steps before the videos.
  const names = (env.FORGE_ONLY ?? '').split(',').map((n) => n.trim()).filter(Boolean);
  const only = CLIPS.map((c) => c.key).filter((key) => names.includes(key));
  return cloudProvider({
    // With no sign-in every request is refused before this one is used.
    cloud: cloud ?? { balance: async () => null, look: () => Promise.reject(new Error('no sign-in')), media: () => Promise.reject(new Error('no sign-in')) },
    tools: options.tools ?? ffmpegTools(),
    // A test with fake models gets a folder of its own, away from real fighters.
    store: env.FORGE_DIR?.trim() || (options.cloud ? mkdtempSync(join(tmpdir(), 'ff-forge-test-')) : join(homedir(), '.fight-friends-forge')),
    lookModel: env.FORGE_LOOK_MODEL || undefined,
    imageModel: env.FORGE_IMAGE_MODEL || undefined,
    videoModel: env.FORGE_VIDEO_MODEL || undefined,
    parallel: number('FORGE_PARALLEL'),
    retakes: number('FORGE_RETAKES'),
    only: names.length > 0 ? only : undefined,
    keep: env.FORGE_KEEP === '1',
    skipBalance: env.FORGE_SKIP_BALANCE === '1',
    problem: cloud ? null : 'The forge has no PipeFX sign-in. Sign in to the PipeFX desktop app on the computer of the forge.',
  });
}

/** Make the server without starting it, so tests can run it on any port. */
export function createForgeServer(options: ForgeOptions = {}): Server {
  const env = options.env ?? process.env;
  const mode = options.mode ?? env.FORGE_MODE ?? '';
  const provider: Provider | null = mode === 'mock' ? mockProvider(options.speed ?? 1) : mode === 'pipefx' ? realProvider(options, env) : null;
  const paid = provider !== null && !provider.test;
  const origins = (env.FORGE_ORIGINS ?? 'http://localhost:5173').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
  const jobs = new Map<string, Job>();
  // The fighters that an earlier run of the server kept.
  if (provider && !provider.problem?.()) for (const job of provider.load?.() ?? []) jobs.set(job.view.id, job);
  const life = provider?.life ?? JOB_LIFE_MS;

  const sweep = (): void => {
    const now = Date.now();
    for (const [id, job] of jobs) {
      if (now - job.made <= life || job.view.state === 'working') continue;
      jobs.delete(id);
      provider?.forget?.(job);
    }
  };

  const start = (name: string, author: string, photo: string, clips: ClipKey[] | undefined): Job => {
    const job = new Job(randomBytes(9).toString('base64url'), name, author, provider!.test);
    jobs.set(job.view.id, job);
    provider!.run(job, photo, clips).then(
      () => {
        job.view.state = 'done';
      },
      (e: unknown) => {
        job.view.state = 'failed';
        // Only a message that was written for the player goes out.
        job.view.error = e instanceof ForgeError ? e.message : 'The fighter could not be made. Try again.';
        if (!(e instanceof ForgeError)) console.error(e);
      },
    );
    return job;
  };

  return createServer(async (req, res) => {
    // A server that spends credits answers only the game: another web page
    // that is open in the same browser must not be able to start a fighter.
    const from = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    const origin = paid ? (origins.includes(from) ? from : origins[0] ?? 'null') : '*';
    const reply = (status: number, body: unknown): void => send(res, status, body, origin);
    try {
      sweep();
      if (paid && from !== '' && !origins.includes(from)) return reply(403, { error: 'This page cannot use the forge.' });
      if (req.method === 'OPTIONS') return reply(204, {});
      const parts = new URL(req.url ?? '/', 'http://localhost').pathname.split('/').filter(Boolean);
      const problem = provider?.problem?.() ?? null;

      if (req.method === 'GET' && parts.length === 0) {
        const info: ForgeInfo = {
          name: 'fight-friends-forge',
          mode: provider && !problem ? mode : 'off',
          test: provider?.test ?? false,
          credits: provider?.credits ?? 0,
          minutes: provider?.minutes ?? 0,
          puppet: provider?.puppet ?? { credits: 0, minutes: 0 },
        };
        return reply(200, info);
      }
      if (parts[0] !== 'fighters') return reply(404, { error: 'not found' });

      if (req.method === 'POST' && parts.length === 1) {
        if (!provider) return reply(503, { error: 'The forge server cannot make a fighter yet.' });
        if (problem) return reply(503, { error: problem });
        // A web page can send text to any address without asking. JSON it must ask for.
        if (paid && !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return reply(415, { error: 'bad request' });
        let body: Record<string, unknown>;
        try {
          body = JSON.parse(await readText(req)) as Record<string, unknown>;
        } catch (e) {
          const big = e instanceof Error && e.message === 'too big';
          return reply(big ? 413 : 400, { error: big ? 'The photo is too big.' : 'bad request' });
        }
        const name = cleanName(body?.name, 24);
        if (name === '') return reply(400, { error: 'The fighter needs a name.' });
        if (typeof body.photo !== 'string' || !PHOTO.test(body.photo)) {
          return reply(400, { error: 'The photo must be a JPEG, PNG or WebP picture.' });
        }
        // { clips: [] } films no clip: a fighter for the arena, with only its look and puppet parts.
        let clips: ClipKey[] | undefined;
        if (body.clips !== undefined) {
          if (!Array.isArray(body.clips)) return reply(400, { error: 'bad request' });
          const asked = body.clips as unknown[];
          clips = CLIPS.map((c) => c.key).filter((key) => asked.includes(key));
        }
        const working = [...jobs.values()].filter((j) => j.view.state === 'working').length;
        if (jobs.size >= MAX_JOBS || (paid && working >= 1)) {
          return reply(503, { error: paid && working >= 1 ? 'The forge makes another fighter now. Try again in a few minutes.' : 'The forge is busy. Try again in a few minutes.' });
        }
        return reply(200, { id: start(name, cleanName(body.author, 40) || 'A friend', body.photo, clips).view.id });
      }

      const job = jobs.get(parts[1] ?? '');
      if (!job) return reply(404, { error: 'no such fighter' });

      // Film the moves that are missing one more time.
      if (req.method === 'POST' && parts.length === 3 && parts[2] === 'film') {
        if (paid && !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return reply(415, { error: 'bad request' });
        if (!provider?.again || !job.view.again || job.view.state !== 'done') return reply(409, { error: 'This fighter has no moves to film now.' });
        // { clips: ["jump"] } films only those moves. With no list, all missing moves are filmed.
        let only: ClipKey[] | undefined;
        try {
          const asked = (JSON.parse((await readText(req)) || '{}') as { clips?: unknown }).clips;
          if (asked !== undefined) {
            const missing = job.view.clips.filter((c) => c.state === 'skip').map((c) => c.key);
            only = Array.isArray(asked) ? missing.filter((key) => asked.includes(key)) : [];
            if (only.length === 0) return reply(409, { error: 'That move cannot be filmed now.' });
          }
        } catch {
          return reply(400, { error: 'bad request' });
        }
        if (paid && [...jobs.values()].some((j) => j.view.state === 'working')) {
          return reply(503, { error: 'The forge makes another fighter now. Try again in a few minutes.' });
        }
        job.view.state = 'working';
        provider.again(job, only).catch((e: unknown) => {
          // The fighter stays as it was. The player reads why no move was filmed.
          job.view.state = 'done';
          job.view.note = e instanceof ForgeError ? e.message : 'The moves could not be filmed. Try again.';
          if (!(e instanceof ForgeError)) console.error(e);
        });
        return reply(200, { id: job.view.id });
      }
      if (req.method !== 'GET') return reply(404, { error: 'not found' });
      if (parts.length === 2) return reply(200, job.view);
      if (parts.length === 4 && parts[2] === 'clips') {
        const strip = job.strips.get(parts[3] as ClipKey);
        if (!strip) return reply(404, { error: 'that clip is not ready' });
        res.writeHead(200, { 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'no-store' });
        return res.end(strip);
      }
      return reply(404, { error: 'not found' });
    } catch {
      return reply(500, { error: 'The forge server had a problem. Try again.' });
    }
  });
}

// Start listening only when this file is run directly.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.env.FORGE_MODE ?? '';
  // A server that spends credits is for this computer only.
  const host = mode === 'pipefx' ? '127.0.0.1' : undefined;
  createForgeServer().listen(PORT, host, () => {
    console.log(`Fight Friends forge server listening on port ${PORT}`);
    console.log(
      mode === 'mock'
        ? 'TEST MODE: every photo gives a copy of the fighter Vendo, at no cost.'
        : mode === 'pipefx'
          ? readSignIn()
            ? 'PIPEFX MODE: every fighter costs credits of the PipeFX account of this computer.'
            : 'PIPEFX MODE, but this computer has no PipeFX sign-in: no fighter can be made.'
          : 'No mode is set. Start it with FORGE_MODE=mock for the test mode, or FORGE_MODE=pipefx for the real one.',
    );
  });
}
