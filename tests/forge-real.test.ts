// The real mode of the forge server, with fakes in place of PipeFX Cloud and
// ffmpeg: no model runs and nothing is paid.

import { mkdtempSync, readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CloudError, type Cloud } from '../server/cloud';
import { createForgeServer } from '../server/forge';
import { judge, type CutReport, type Tools } from '../server/real';
import { validateCharacter } from '../src/balance/validate';
import { CLIPS, type ClipKey, type ClipMeta, type JobView } from '../src/forge/job';
import { clipPrompt, parseDesign, standPrompt, type ClipWords } from '../src/forge/prompts';

const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const GAME = 'http://localhost:5173';
const SLOW = 60_000;

const vendo = JSON.parse(readFileSync(new URL('../characters/community/vendo/character.json', import.meta.url), 'utf8')) as Record<string, unknown>;
const DESIGN = JSON.stringify({
  character: vendo,
  sheet: { person: 'a robot in a green hoodie', head: 'a TV head', torso: 'a hoodie', upperArm: 'a sleeve', forearm: 'a red glove', thigh: 'jeans', shin: 'a sneaker', background: 'magenta' },
  story: { idea: 'A robot.', strongAt: 'hits', weakAt: 'speed', moveNames: { side: 'Tip Over' } },
  acts: { side: 'falls forward like a fridge.', super: 'slams both fists down' },
});

const GOOD: CutReport = { frames: 96, action: 0.8, edge: 0, dirty: 0, endHeight: 1, endAway: 0.05, endTurned: 40, airborne: null, strange: 0.3 };
const META: ClipMeta = { w: 10, h: 10, ax: 5, ay: 9, n: 8, a: 3, b: 4 };

interface Fakes {
  cloud: Cloud;
  tools: Tools;
  calls: { look: number; picture: number; video: string[] };
}

/** `reports` says what the check of a clip finds, for each take. `gate` holds the first model call until it is opened. */
function fakes(
  options: { balance?: number | null; reports?: (key: ClipKey, take: number) => CutReport | null; gate?: Promise<void>; noCreditsAfter?: number; refuse?: () => boolean } = {},
): Fakes {
  const calls = { look: 0, picture: 0, video: [] as string[] };
  return {
    calls,
    cloud: {
      balance: async () => (options.balance === undefined ? 500 : options.balance),
      look: async () => {
        calls.look++;
        await options.gate;
        return { value: DESIGN, credits: 0.4 };
      },
      media: async (request) => {
        if (typeof request.imageRef === 'string') {
          if (options.noCreditsAfter !== undefined && calls.video.length >= options.noCreditsAfter) {
            throw new CloudError(402, 'INSUFFICIENT_CREDITS', 'Insufficient credits');
          }
          calls.video.push(String(request.prompt));
          // The video model reads the request before it starts to work, and to work costs credits.
          if (options.refuse?.()) throw new CloudError(400, '', 'the specified parameter is not supported');
          return { value: Buffer.from('video'), credits: 4 };
        }
        calls.picture++;
        return { value: Buffer.from('picture'), credits: 2 };
      },
    },
    tools: {
      sheet: async () => ({ png: Buffer.from('sheet'), parts: 6, background: 'magenta' }),
      frame: async () => Buffer.from('start'),
      cut: async (_video, key, _height, _dir, take) => {
        const report = options.reports ? options.reports(key, take) : GOOD;
        if (!report) throw new Error('no fighter');
        // A real jump leaves the ground.
        return { strip: Buffer.from(`${key}-${take}`), meta: META, report: key === 'jump' ? { ...report, airborne: true } : report };
      },
    },
  };
}

let server: Server | null = null;
afterEach(async () => {
  if (server) await new Promise((resolve) => server!.close(resolve));
  server = null;
});

async function start(f: Fakes | null, env: NodeJS.ProcessEnv = {}): Promise<string> {
  server = createForgeServer({ mode: 'pipefx', cloud: f?.cloud, tools: f?.tools, env });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function call(base: string, path: string, body?: unknown, headers: Record<string, string> = { 'Content-Type': 'application/json', Origin: GAME }) {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? { Origin: headers.Origin ?? GAME } : headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, origin: response.headers.get('access-control-allow-origin'), data: (await response.json()) as Record<string, unknown> };
}

async function finish(base: string, id: string): Promise<JobView> {
  let view = (await call(base, `/fighters/${id}`)).data as unknown as JobView;
  for (let i = 0; i < 2000 && view.state === 'working'; i++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    view = (await call(base, `/fighters/${id}`)).data as unknown as JobView;
  }
  return view;
}

describe('forge server, pipefx mode', () => {
  it('makes a fair fighter, films a bad clip again, and leaves out a clip that stays bad', async () => {
    const f = fakes({
      reports: (key, take) => {
        if (key === 'grab' && take === 1) return { ...GOOD, edge: 1 };
        if (key === 'ledge') return null;
        if (key === 'up') return { ...GOOD, strange: 6 };
        return GOOD;
      },
    });
    const base = await start(f);
    const info = (await call(base, '/')).data;
    expect(info).toMatchObject({ mode: 'pipefx', test: false, credits: 5 + 17 * 4 });

    const started = await call(base, '/fighters', { name: 'Robo', author: 'Me', photo: PHOTO });
    expect(started.status).toBe(200);
    expect(started.origin).toBe(GAME);
    const id = String(started.data.id);
    const view = await finish(base, id);

    expect(view.state).toBe('done');
    expect(view.test).toBe(false);
    expect(validateCharacter(view.character).errors).toEqual([]);
    expect(view.character?.name).toBe('Robo');
    expect(view.story?.moveNames.side).toBe('Tip Over');
    expect(view.picture).toBe(`data:image/png;base64,${Buffer.from('sheet').toString('base64')}`);
    expect(view.steps.every((s) => s.state === 'done')).toBe(true);

    const state = (key: ClipKey) => view.clips.find((c) => c.key === key)!;
    // The clip that could not be cut is left out, after a second take.
    expect(state('ledge').state).toBe('skip');
    // The clip that left the picture was filmed again, and the second take is the one in use.
    expect(state('grab')).toMatchObject({ state: 'done', take: 2 });
    expect(Buffer.from(await (await fetch(`${base}/fighters/${id}/clips/grab`, { headers: { Origin: GAME } })).arrayBuffer()).toString()).toBe('grab-2');
    // A soft fault gets a second take too, but the clip is used when it stays.
    expect(state('up').state).toBe('done');
    expect(view.clips.filter((c) => c.state === 'done').length).toBe(16);
    expect(view.note).toMatch(/^1 move did not film well/);
    expect(view.again).toEqual({ clips: 1, credits: 4 });

    expect(f.calls.look).toBe(1);
    expect(f.calls.picture).toBe(2);
    expect(f.calls.video.length).toBe(17 + 3);
    // The words of the design reach the video model.
    expect(f.calls.video.some((p) => p.includes('falls forward like a fridge'))).toBe(true);
  }, SLOW);

  it('films only the actions of FORGE_ONLY', async () => {
    const f = fakes();
    const base = await start(f, { FORGE_ONLY: 'idle, side, nothing' });
    expect((await call(base, '/')).data.credits).toBe(5 + 2 * 4);
    const view = await finish(base, String((await call(base, '/fighters', { name: 'A', photo: PHOTO })).data.id));
    expect(view.state).toBe('done');
    expect(view.clips.filter((c) => c.state === 'done').map((c) => c.key)).toEqual(['idle', 'side']);
    expect(view.clips.filter((c) => c.state === 'skip').length).toBe(15);
    expect(view.note).toBeNull();
    // The other actions are not for this server to film.
    expect(view.again).toBeNull();
    expect(f.calls.video.length).toBe(2);
  }, SLOW);

  it('makes an arena fighter with no video, and films its moves later when the player asks', async () => {
    const f = fakes({ balance: 6 });
    const base = await start(f);
    expect((await call(base, '/')).data.puppet).toEqual({ credits: 5, minutes: 2 });
    const id = String((await call(base, '/fighters', { name: 'Arena', photo: PHOTO, clips: [] })).data.id);
    let view = await finish(base, id);
    expect(view.state).toBe('done');
    expect(validateCharacter(view.character).errors).toEqual([]);
    expect(view.picture).toBe(`data:image/png;base64,${Buffer.from('sheet').toString('base64')}`);
    // The look and the two pictures are made. No video is asked for.
    expect(f.calls.look).toBe(1);
    expect(f.calls.picture).toBe(2);
    expect(f.calls.video.length).toBe(0);
    expect(view.clips.every((c) => c.state === 'skip')).toBe(true);
    expect(view.steps.filter((s) => s.state === 'done').map((s) => s.key)).toEqual(['look', 'body', 'pose']);
    expect(view.note).toBeNull();
    expect(view.again).toEqual({ clips: 17, credits: 68 });

    // Later, from the brawl: the moves are filmed for the same fighter.
    f.cloud.balance = async () => 500;
    expect((await call(base, `/fighters/${id}/film`, {})).status).toBe(200);
    view = await finish(base, id);
    expect(view.clips.every((c) => c.state === 'done')).toBe(true);
    expect(view.again).toBeNull();
    expect(f.calls.look).toBe(1);
    expect(f.calls.picture).toBe(2);
    expect(f.calls.video.length).toBe(17);
  }, SLOW);

  it('does not start an arena fighter when the account has less than its 5 credits', async () => {
    const f = fakes({ balance: 4 });
    const base = await start(f);
    const view = await finish(base, String((await call(base, '/fighters', { name: 'A', photo: PHOTO, clips: [] })).data.id));
    expect(view.state).toBe('failed');
    expect(view.error).toBe('This costs about 5 PipeFX credits. The account has 4.');
    expect(f.calls.look).toBe(0);
  }, SLOW);

  it('does not start when the account has too few credits', async () => {
    const f = fakes({ balance: 20 });
    const base = await start(f);
    const view = await finish(base, String((await call(base, '/fighters', { name: 'A', photo: PHOTO })).data.id));
    expect(view.state).toBe('failed');
    expect(view.error).toBe('This costs about 73 PipeFX credits. The account has 20.');
    expect(f.calls.look).toBe(0);
  }, SLOW);

  it('keeps the clips that were filmed when the credits run out', async () => {
    const f = fakes({ balance: null, noCreditsAfter: 5 });
    const base = await start(f, { FORGE_PARALLEL: '1' });
    const view = await finish(base, String((await call(base, '/fighters', { name: 'A', photo: PHOTO })).data.id));
    expect(view.state).toBe('done');
    expect(view.clips.filter((c) => c.state === 'done').length).toBe(5);
    expect(view.note).toMatch(/does not have enough credits.* 12 moves are not filmed/);
    expect(view.again).toEqual({ clips: 12, credits: 48 });
  }, SLOW);

  it('keeps the fighter when the video model refuses the request, and films the moves when the player asks again', async () => {
    let refuse = true;
    const f = fakes({ refuse: () => refuse });
    const base = await start(f);
    const id = String((await call(base, '/fighters', { name: 'A', photo: PHOTO })).data.id);
    let view = await finish(base, id);
    // The fighter and its body are there. No move is, and the note says the true cause.
    expect(view.state).toBe('done');
    expect(view.character?.name).toBe('A');
    expect(view.clips.every((c) => c.state === 'skip')).toBe(true);
    expect(view.note).toBe('The video model did not accept the request, so 17 moves are not filmed. No credits were used for them.');
    expect(view.again).toEqual({ clips: 17, credits: 68 });
    // The same request gets the same no: there is no second take.
    expect(f.calls.video.length).toBe(17);
    expect(f.calls.picture).toBe(2);

    refuse = false;
    expect((await call(base, `/fighters/${id}/film`, {})).status).toBe(200);
    view = await finish(base, id);
    expect(view.state).toBe('done');
    expect(view.clips.every((c) => c.state === 'done')).toBe(true);
    expect(view.note).toBeNull();
    expect(view.again).toBeNull();
    // Only the videos were made again: the fighter and its pictures were not paid for two times.
    expect(f.calls.look).toBe(1);
    expect(f.calls.picture).toBe(2);
    expect(f.calls.video.length).toBe(34);
    expect((await call(base, `/fighters/${id}/film`, {})).status).toBe(409);
  }, SLOW);

  it('does not keep a take with a hard fault when the server stops during the second take', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ff-forge-stop-'));
    let open = (): void => undefined;
    const gate = new Promise<void>((resolve) => (open = resolve));
    let videos = 0;
    const f = fakes({ reports: (key) => (key === 'jump' ? { ...GOOD, edge: 1 } : GOOD) });
    const media = f.cloud.media;
    // The second take of the jump (video 18) never comes back: the server is stopped while it waits.
    f.cloud.media = async (request) => {
      if (typeof request.imageRef === 'string' && ++videos === 18) await gate;
      return media(request);
    };
    const first = await start(f, { FORGE_DIR: dir });
    const id = String((await call(first, '/fighters', { name: 'A', photo: PHOTO })).data.id);
    for (let i = 0; i < 500 && videos < 18; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(videos).toBe(18);
    await new Promise((resolve) => server!.close(resolve));

    const base = await start(fakes(), { FORGE_DIR: dir });
    const view = (await call(base, `/fighters/${id}`)).data as unknown as JobView;
    expect(view.state).toBe('done');
    expect(view.clips.find((c) => c.key === 'jump')?.state).toBe('skip');
    expect(view.clips.filter((c) => c.state === 'done').length).toBe(16);
    expect(view.again).toEqual({ clips: 1, credits: 4 });
    expect(view.note).toMatch(/^The forge stopped while it made this fighter/);
    open();
  }, SLOW);

  it('films one missing move when the player clicks it', async () => {
    let bad = true;
    const f = fakes({ reports: (key) => (bad && (key === 'jump' || key === 'ledge') ? { ...GOOD, edge: 1 } : GOOD) });
    const base = await start(f);
    const id = String((await call(base, '/fighters', { name: 'A', photo: PHOTO })).data.id);
    let view = await finish(base, id);
    expect(view.again).toEqual({ clips: 2, credits: 8 });
    const before = f.calls.video.length;

    bad = false;
    // A move that is there, and a name that is no move, cannot be asked for.
    expect((await call(base, `/fighters/${id}/film`, { clips: ['idle'] })).status).toBe(409);
    expect((await call(base, `/fighters/${id}/film`, { clips: 'jump' })).status).toBe(409);
    expect((await call(base, `/fighters/${id}/film`, { clips: ['jump'] })).status).toBe(200);
    view = await finish(base, id);
    expect(view.clips.find((c) => c.key === 'jump')?.state).toBe('done');
    // The other missing move was not filmed, and it can still be asked for.
    expect(view.clips.find((c) => c.key === 'ledge')?.state).toBe('skip');
    expect(view.again).toEqual({ clips: 1, credits: 4 });
    expect(f.calls.video.length).toBe(before + 1);
  }, SLOW);

  it('still has a fighter after the server starts again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ff-forge-keep-'));
    const f = fakes({ reports: (key) => (key === 'ledge' ? null : GOOD) });
    const first = await start(f, { FORGE_DIR: dir });
    const id = String((await call(first, '/fighters', { name: 'Kept', photo: PHOTO })).data.id);
    expect((await finish(first, id)).state).toBe('done');
    await new Promise((resolve) => server!.close(resolve));

    const base = await start(fakes(), { FORGE_DIR: dir });
    const view = (await call(base, `/fighters/${id}`)).data as unknown as JobView;
    expect(view).toMatchObject({ state: 'done', name: 'Kept', again: { clips: 1, credits: 4 } });
    expect(view.clips.filter((c) => c.state === 'done').length).toBe(16);
    expect(Buffer.from(await (await fetch(`${base}/fighters/${id}/clips/idle`, { headers: { Origin: GAME } })).arrayBuffer()).toString()).toBe('idle-1');
    // The move that was missing can be filmed on the new server.
    expect((await call(base, `/fighters/${id}/film`, {})).status).toBe(200);
    const after = await finish(base, id);
    expect(after.clips.every((c) => c.state === 'done')).toBe(true);
    expect(after.again).toBeNull();
  }, SLOW);

  it('answers only the game, and makes one fighter at a time', async () => {
    let open = (): void => undefined;
    const f = fakes({ gate: new Promise<void>((resolve) => (open = resolve)) });
    const base = await start(f);
    const body = { name: 'A', photo: PHOTO };

    const stranger = await call(base, '/fighters', body, { 'Content-Type': 'application/json', Origin: 'https://example.com' });
    expect(stranger.status).toBe(403);
    expect(stranger.origin).toBe(GAME);
    // A web page can send text without asking first: that must not start a fighter.
    expect((await call(base, '/fighters', body, { 'Content-Type': 'text/plain', Origin: GAME })).status).toBe(415);
    expect(f.calls.look).toBe(0);

    const first = await call(base, '/fighters', body);
    expect(first.status).toBe(200);
    const second = await call(base, '/fighters', body);
    expect(second.status).toBe(503);
    expect(second.data.error).toMatch(/another fighter/);
    open();
    expect((await finish(base, String(first.data.id))).state).toBe('done');
  }, SLOW);

  it('says that it is off when the computer has no PipeFX sign-in', async () => {
    const base = await start(null, { PIPEFX_CONFIG_DIR: mkdtempSync(join(tmpdir(), 'ff-no-sign-in-')) });
    expect((await call(base, '/')).data.mode).toBe('off');
    const refused = await call(base, '/fighters', { name: 'A', photo: PHOTO });
    expect(refused.status).toBe(503);
    expect(refused.data.error).toMatch(/no PipeFX sign-in/);
  });
});

describe('the check of a clip', () => {
  const whats = (key: ClipKey, report: Partial<CutReport>, meta: Partial<ClipMeta> = {}) =>
    judge(key, { ...META, ...meta }, { ...GOOD, ...report }).map((f) => `${f.hard ? 'HARD' : 'soft'} ${f.what}`);

  it('passes a good clip', () => {
    for (const clip of CLIPS) expect(whats(clip.key, { airborne: clip.key === 'jump' ? true : null })).toEqual([]);
  });

  it('finds the usual faults of a video model', () => {
    expect(whats('side', { edge: 0.5 })).toEqual(['HARD the fighter leaves the picture']);
    expect(whats('side', { endHeight: 1.9 })).toEqual(['HARD the camera zooms in']);
    expect(whats('side', { endHeight: 1.4 })).toEqual(['soft the size changes']);
    expect(whats('side', { endAway: 1.2, endTurned: 0.3 })).toEqual(['HARD the fighter turns around']);
    expect(whats('side', { action: 0.02 })).toEqual(['HARD nothing happens']);
    expect(whats('side', { strange: 7 })).toEqual(['soft effects on the fighter']);
    expect(whats('jump', { airborne: false })).toEqual(['HARD no jump']);
    expect(whats('air', { airborne: false })).toEqual(['soft the attack stays on the ground']);
    expect(whats('run', {}, { n: 2 })).toEqual(['HARD too few frames']);
  });

  it('lets a hold end in its pose, and the stand be calm', () => {
    expect(whats('shield', { endHeight: 0.7, endAway: 1.1, endTurned: 0.4 })).toEqual([]);
    // With the arms over the head the fighter is taller: that is no zoom.
    expect(whats('ledge', { endHeight: 1.7 })).toEqual([]);
    expect(whats('idle', { action: 0.03 })).toEqual([]);
  });
});

describe('the video prompts', () => {
  const words: ClipWords = { acts: { side: 'swings a pan forward' }, styles: { neutral: 'kick', up: 'uppercut' }, special: 'projectile', background: 'green' };

  it('has a prompt for every action, with the rules that keep a clip usable', () => {
    for (const clip of CLIPS) {
      const prompt = clipPrompt(clip.key, words);
      expect(prompt).toContain('flat green background');
      expect(prompt).toContain('Fixed camera');
      expect(prompt).not.toContain('undefined');
    }
  });

  it('uses the words of the design, then the style of the attack, then a plain punch', () => {
    expect(clipPrompt('side', words)).toContain('swings a pan forward');
    expect(clipPrompt('neutral', words)).toContain('kicks hard with the front leg');
    expect(clipPrompt('down', words)).toContain('throws a fast straight punch');
    expect(clipPrompt('special', words)).toContain('throwing motion');
  });

  it('reads the acts of a design and drops the end mark', () => {
    expect(parseDesign(DESIGN).acts).toEqual({ side: 'falls forward like a fridge', super: 'slams both fists down' });
    expect(parseDesign('{"character":{}}').acts).toEqual({});
  });

  it('asks for the standing fighter on the colour that it does not wear', () => {
    expect(standPrompt('Robo', parseDesign(DESIGN).sheet, 'magenta')).toContain('bright magenta, #ff00ff');
    expect(standPrompt('Robo', parseDesign(DESIGN).sheet, 'green')).toContain('Do not use green anywhere');
  });
});
