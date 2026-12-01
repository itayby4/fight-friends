import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createForgeServer } from '../server/forge';
import { validateCharacter } from '../src/balance/validate';
import { CLIPS, type JobView } from '../src/forge/job';

const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

async function start(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function call(base: string, path: string, body?: unknown) {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: (await response.json()) as Record<string, unknown> };
}

describe('forge server, test mode', () => {
  const server = createForgeServer({ mode: 'mock', speed: 0 });
  let base = '';
  beforeAll(async () => {
    base = await start(server);
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('says that it is in test mode', async () => {
    expect((await call(base, '/')).data).toMatchObject({ name: 'fight-friends-forge', mode: 'mock', test: true });
  });

  it('makes a fair fighter with a picture and a strip for every action', async () => {
    const started = await call(base, '/fighters', { name: '  My  Fighter ', author: 'Me', photo: PHOTO });
    expect(started.status).toBe(200);
    const id = String(started.data.id);

    let view = (await call(base, `/fighters/${id}`)).data as unknown as JobView;
    for (let i = 0; i < 400 && view.state === 'working'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      view = (await call(base, `/fighters/${id}`)).data as unknown as JobView;
    }
    expect(view.state).toBe('done');
    expect(view.name).toBe('My Fighter');
    expect(view.steps.every((s) => s.state === 'done')).toBe(true);
    expect(view.story?.moveNames.side).toBeTruthy();
    expect(view.character?.name).toBe('My Fighter');
    expect(validateCharacter(view.character).errors).toEqual([]);
    expect(view.picture).toMatch(/^data:image\/png;base64,/);
    expect(view.clips.map((c) => c.key)).toEqual(CLIPS.map((c) => c.key));
    expect(view.clips.every((c) => c.state === 'done' && c.meta && c.meta.n > 0)).toBe(true);

    const strip = await fetch(`${base}/fighters/${id}/clips/idle`);
    expect(strip.headers.get('content-type')).toBe('image/png');
    expect((await strip.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    expect((await call(base, `/fighters/${id}/clips/nothing`)).status).toBe(404);
  }, 60_000);

  it('makes an arena fighter with no clips: only the look and the puppet parts', async () => {
    const info = (await call(base, '/')).data;
    expect(info.puppet).toEqual({ credits: 0, minutes: 0 });

    const started = await call(base, '/fighters', { name: 'Arena Me', author: 'Me', photo: PHOTO, clips: [] });
    expect(started.status).toBe(200);
    const id = String(started.data.id);
    // Every clip is left out from the first answer, so the game knows at once that no video comes.
    let view = (await call(base, `/fighters/${id}`)).data as unknown as JobView;
    expect(view.clips.every((c) => c.state === 'skip')).toBe(true);
    for (let i = 0; i < 400 && view.state === 'working'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      view = (await call(base, `/fighters/${id}`)).data as unknown as JobView;
    }
    expect(view.state).toBe('done');
    expect(view.character?.name).toBe('Arena Me');
    expect(validateCharacter(view.character).errors).toEqual([]);
    expect(view.picture).toMatch(/^data:image\/png;base64,/);
    expect(Object.fromEntries(view.steps.map((s) => [s.key, s.state]))).toEqual({ look: 'done', body: 'done', pose: 'done', film: 'wait', cut: 'wait' });
    expect(view.clips.every((c) => c.state === 'skip' && c.meta === null)).toBe(true);
    expect((await call(base, `/fighters/${id}/clips/idle`)).status).toBe(404);
  }, 60_000);

  it('films only the clips that are asked for, and refuses a clip list that is not a list', async () => {
    const started = await call(base, '/fighters', { name: 'Two', photo: PHOTO, clips: ['idle', 'side', 'nothing'] });
    const id = String(started.data.id);
    let view = (await call(base, `/fighters/${id}`)).data as unknown as JobView;
    for (let i = 0; i < 400 && view.state === 'working'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      view = (await call(base, `/fighters/${id}`)).data as unknown as JobView;
    }
    expect(view.state).toBe('done');
    expect(view.clips.filter((c) => c.state === 'done').map((c) => c.key)).toEqual(['idle', 'side']);
    expect((await call(base, '/fighters', { name: 'A', photo: PHOTO, clips: 'none' })).status).toBe(400);
  }, 60_000);

  it('refuses a request with no name, no photo, or a file that is not a picture', async () => {
    expect((await call(base, '/fighters', { name: '', photo: PHOTO })).status).toBe(400);
    expect((await call(base, '/fighters', { name: 'A' })).status).toBe(400);
    expect((await call(base, '/fighters', { name: 'A', photo: 'data:text/html;base64,PGI+' })).status).toBe(400);
    expect((await call(base, '/fighters/nobody')).status).toBe(404);
    expect((await call(base, '/nothing')).status).toBe(404);
  });
});

describe('forge server, no mode', () => {
  const server = createForgeServer({ mode: '' });
  let base = '';
  beforeAll(async () => {
    base = await start(server);
  });
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('says that it cannot make a fighter', async () => {
    expect((await call(base, '/')).data.mode).toBe('off');
    expect((await call(base, '/fighters', { name: 'A', photo: PHOTO })).status).toBe(503);
  });
});
