import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRoomServer } from '../server/signal.mjs';

const server = createRoomServer();
let base = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

async function call(path: string, body?: unknown) {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: (await response.json()) as Record<string, unknown> };
}

const OFFER = 'a'.repeat(300);
const ANSWER = 'b'.repeat(300);

describe('room server', () => {
  it('passes an offer and an answer between two players', async () => {
    const opened = await call('/rooms', { offer: OFFER });
    expect(opened.status).toBe(200);
    const code = String(opened.data.code);
    expect(code).toMatch(/^[A-Z]{4}$/);

    // The friend may type the code in small letters.
    const found = await call(`/rooms/${code.toLowerCase()}`);
    expect(found.data.offer).toBe(OFFER);

    expect((await call(`/rooms/${code}/answer`)).data.answer).toBeNull();
    expect((await call(`/rooms/${code}/answer`, { answer: ANSWER })).status).toBe(200);
    expect((await call(`/rooms/${code}/answer`)).data.answer).toBe(ANSWER);
  });

  it('lets only one friend join a room', async () => {
    const code = String((await call('/rooms', { offer: OFFER })).data.code);
    await call(`/rooms/${code}/answer`, { answer: ANSWER });
    expect((await call(`/rooms/${code}/answer`, { answer: ANSWER })).status).toBe(409);
  });

  it('says so when a room does not exist', async () => {
    expect((await call('/rooms/ZZZZ')).status).toBe(404);
    expect((await call('/nothing')).status).toBe(404);
  });

  it('refuses things that are not connection codes', async () => {
    expect((await call('/rooms', { offer: 'short' })).status).toBe(400);
    expect((await call('/rooms', { offer: '<script>'.repeat(20) })).status).toBe(400);
    expect((await call('/rooms', { offer: 'x'.repeat(30000) })).status).toBe(400);
    const code = String((await call('/rooms', { offer: OFFER })).data.code);
    expect((await call(`/rooms/${code}/answer`, { answer: 42 })).status).toBe(400);
  });
});
