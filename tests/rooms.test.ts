import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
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

const OFFERS = ['c', 'd', 'e'].map((letter) => letter.repeat(300));

describe('group rooms (arena)', () => {
  it('gives the seats out in order, one offer each', async () => {
    const opened = await call('/groups', { offers: OFFERS });
    expect(opened.status).toBe(200);
    const code = String(opened.data.code);
    expect(code).toMatch(/^[A-Z]{4}$/);

    const first = await call(`/groups/${code}/join`, {});
    expect(first.status).toBe(200);
    expect(first.data).toEqual({ seat: 1, offer: OFFERS[0] });
    // The friend may type the code in small letters.
    const second = await call(`/groups/${code.toLowerCase()}/join`, {});
    expect(second.data).toEqual({ seat: 2, offer: OFFERS[1] });
    const third = await call(`/groups/${code}/join`, {});
    expect(third.data).toEqual({ seat: 3, offer: OFFERS[2] });
  });

  it('says 409 when every seat is taken', async () => {
    const code = String((await call('/groups', { offers: OFFERS.slice(0, 2) })).data.code);
    expect((await call(`/groups/${code}/join`, {})).status).toBe(200);
    expect((await call(`/groups/${code}/join`, {})).status).toBe(200);
    expect((await call(`/groups/${code}/join`, {})).status).toBe(409);
  });

  it('passes each seat\'s answer to the host', async () => {
    const code = String((await call('/groups', { offers: OFFERS })).data.code);
    expect((await call(`/groups/${code}`)).data).toEqual({ answers: [null, null, null], taken: 0 });
    await call(`/groups/${code}/join`, {});
    await call(`/groups/${code}/join`, {});

    // The friend in seat 2 answers first.
    const answer2 = 'f'.repeat(300);
    expect((await call(`/groups/${code}/answer`, { seat: 2, answer: answer2 })).status).toBe(200);
    expect((await call(`/groups/${code}`)).data).toEqual({ answers: [null, answer2, null], taken: 2 });
    const answer1 = 'g'.repeat(300);
    expect((await call(`/groups/${code}/answer`, { seat: 1, answer: answer1 })).status).toBe(200);
    expect((await call(`/groups/${code}`)).data.answers).toEqual([answer1, answer2, null]);

    // A seat answers only once.
    expect((await call(`/groups/${code}/answer`, { seat: 1, answer: answer2 })).status).toBe(409);
  });

  it('refuses bad input', async () => {
    // Bad offers.
    expect((await call('/groups', { offers: [] })).status).toBe(400);
    expect((await call('/groups', { offers: [...OFFERS, OFFERS[0]] })).status).toBe(400);
    expect((await call('/groups', { offers: ['short'] })).status).toBe(400);
    expect((await call('/groups', { offers: OFFER })).status).toBe(400);
    expect((await call('/groups', { offers: [OFFER, '<script>'.repeat(20)] })).status).toBe(400);
    expect((await call('/groups', null)).status).toBe(400);
    expect((await call('/groups', { offers: ['x'.repeat(9000), OFFER, OFFER] })).status).toBe(400);

    // Bad seats and answers.
    const code = String((await call('/groups', { offers: OFFERS })).data.code);
    await call(`/groups/${code}/join`, {});
    expect((await call(`/groups/${code}/answer`, { seat: 2, answer: ANSWER })).status).toBe(400);
    expect((await call(`/groups/${code}/answer`, { seat: 0, answer: ANSWER })).status).toBe(400);
    expect((await call(`/groups/${code}/answer`, { seat: '1', answer: ANSWER })).status).toBe(400);
    expect((await call(`/groups/${code}/answer`, { seat: 1, answer: 42 })).status).toBe(400);
    expect((await call(`/groups/${code}/answer`, { seat: 1, answer: 'short' })).status).toBe(400);

    // No such room, and no such route.
    expect((await call('/groups/ZZZZ')).status).toBe(404);
    expect((await call('/groups/ZZZZ/join', {})).status).toBe(404);
    expect((await call(`/groups/${code}/other`, {})).status).toBe(404);
  });

  it('keeps the brawl rooms and the group rooms apart', async () => {
    const group = String((await call('/groups', { offers: OFFERS })).data.code);
    const room = String((await call('/rooms', { offer: OFFER })).data.code);
    expect(group).not.toBe(room);
    expect((await call(`/rooms/${group}`)).status).toBe(404);
    expect((await call(`/groups/${room}`)).status).toBe(404);
  });
});

describe('group room client (src/net/rooms.ts)', () => {
  it('a host and two friends swap offers and answers through the server', async () => {
    // The client reads the server address when it loads.
    vi.stubEnv('VITE_SIGNAL_URL', base);
    vi.resetModules();
    const rooms = await import('../src/net/rooms');
    try {
      expect(rooms.roomServer).toBe(base);
      const code = await rooms.openGroup(OFFERS.slice(0, 2));

      const one = await rooms.joinGroup(code.toLowerCase());
      const two = await rooms.joinGroup(` ${code} `);
      expect([one.seat, two.seat]).toEqual([1, 2]);
      expect([one.offer, two.offer]).toEqual(OFFERS.slice(0, 2));
      await expect(rooms.joinGroup(code)).rejects.toThrow(/full/);

      const got: [number, string][] = [];
      const waiting = rooms.waitForGroupAnswers(code, () => true, (seat, answer) => got.push([seat, answer]));
      await rooms.answerGroup(code, two.seat, 'h'.repeat(300));
      await rooms.answerGroup(code, one.seat, 'i'.repeat(300));
      expect(await waiting).toBe(true);
      expect(got.sort()).toEqual([
        [1, 'i'.repeat(300)],
        [2, 'h'.repeat(300)],
      ]);
      expect(await rooms.waitForGroupAnswers('ZZZZ', () => true, () => {})).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
