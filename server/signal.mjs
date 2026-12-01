// A tiny room server for Fight Friends. It lets two players find each other
// with a short code like "KXPM" instead of swapping long codes by hand.
// A group room does the same for the arena, where up to three friends join
// one host.
//
//   node server/signal.mjs          (listens on port 8787, or $PORT)
//
// It only passes the two connection codes between the players. The game
// itself never goes through this server: once connected, the two browsers
// talk to each other directly. Rooms live in memory and vanish after ten
// minutes. It has no dependencies and stores nothing on disk.

import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const PORT = Number(process.env.PORT ?? 8787);
const ROOM_LIFE_MS = 10 * 60 * 1000;
const MAX_ROOMS = 500;
// Big enough for a group room: three offers of up to 8000 letters each.
const MAX_BODY = 26000;
/** A group room has one seat for each friend: the host plus three friends. */
const MAX_SEATS = 3;
// No letters that look alike (I, O) or sound alike on the phone.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/** @type {Map<string, { offer: string, answer: string | null, made: number }>} */
const rooms = new Map();
/**
 * Group rooms for the arena. Each seat has its own offer and answer. Seats
 * are numbered from 1, because the host is player 0.
 * @type {Map<string, { offers: string[], answers: (string | null)[], taken: number, made: number }>}
 */
const groups = new Map();

function newCode() {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) code += LETTERS[Math.floor(Math.random() * LETTERS.length)];
    if (!rooms.has(code) && !groups.has(code)) return code;
  }
  return null;
}

function sweep() {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.made > ROOM_LIFE_MS) rooms.delete(code);
  }
  for (const [code, group] of groups) {
    if (now - group.made > ROOM_LIFE_MS) groups.delete(code);
  }
}

/** Rooms of both kinds share one limit. */
function full() {
  return rooms.size + groups.size >= MAX_ROOMS;
}

function send(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function readText(req) {
  return new Promise((resolve, reject) => {
    let text = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      // Too much: stop keeping it, but let the sender finish so they get a
      // proper "no" instead of a broken connection. Cut off real floods.
      if (size > MAX_BODY) text = '';
      else text += chunk;
      if (size > MAX_BODY * 50) req.destroy();
    });
    req.on('end', () => (size > MAX_BODY ? reject(new Error('too big')) : resolve(text)));
    req.on('error', reject);
  });
}

/** A connection code is base64url text of a sensible length. */
function validCode(value) {
  return typeof value === 'string' && value.length > 20 && value.length < 8000 && /^[\w-]+$/.test(value);
}

async function handle(req, res) {
  try {
    sweep();
    if (req.method === 'OPTIONS') return send(res, 204, {});
    const url = new URL(req.url ?? '/', 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);

    if (req.method === 'GET' && parts.length === 0) {
      return send(res, 200, { name: 'fight-friends-rooms', rooms: rooms.size, groups: groups.size });
    }
    if (parts[0] === 'groups') return await handleGroup(req, res, parts);
    if (parts[0] !== 'rooms') return send(res, 404, { error: 'not found' });

    // Host: open a room with an offer, get a short code back.
    if (req.method === 'POST' && parts.length === 1) {
      const body = JSON.parse(await readText(req));
      if (!validCode(body.offer)) return send(res, 400, { error: 'bad offer' });
      if (full()) return send(res, 503, { error: 'server is full, try again soon' });
      const code = newCode();
      if (!code) return send(res, 503, { error: 'no free code, try again' });
      rooms.set(code, { offer: body.offer, answer: null, made: Date.now() });
      return send(res, 200, { code });
    }

    const room = rooms.get(String(parts[1] ?? '').toUpperCase());
    if (!room) return send(res, 404, { error: 'no such room' });

    // Friend: fetch the host's offer.
    if (req.method === 'GET' && parts.length === 2) return send(res, 200, { offer: room.offer });

    if (parts[2] === 'answer') {
      // Friend: leave the answer. Host: pick it up.
      if (req.method === 'POST') {
        const body = JSON.parse(await readText(req));
        if (!validCode(body.answer)) return send(res, 400, { error: 'bad answer' });
        if (room.answer) return send(res, 409, { error: 'someone already joined this room' });
        room.answer = body.answer;
        return send(res, 200, { ok: true });
      }
      if (req.method === 'GET') return send(res, 200, { answer: room.answer });
    }
    return send(res, 404, { error: 'not found' });
  } catch {
    return send(res, 400, { error: 'bad request' });
  }
}

/** The group rooms of the arena. Errors go to the catch in handle(). */
async function handleGroup(req, res, parts) {
  // Host: open a group room with one offer for each seat, get a short code back.
  if (req.method === 'POST' && parts.length === 1) {
    const body = JSON.parse(await readText(req));
    const offers = body?.offers;
    if (!Array.isArray(offers) || offers.length < 1 || offers.length > MAX_SEATS || !offers.every(validCode)) {
      return send(res, 400, { error: 'bad offers' });
    }
    if (full()) return send(res, 503, { error: 'server is full, try again soon' });
    const code = newCode();
    if (!code) return send(res, 503, { error: 'no free code, try again' });
    groups.set(code, { offers: offers.slice(), answers: offers.map(() => null), taken: 0, made: Date.now() });
    return send(res, 200, { code });
  }

  const group = groups.get(String(parts[1] ?? '').toUpperCase());
  if (!group) return send(res, 404, { error: 'no such room' });

  // Host: see which seats have an answer.
  if (req.method === 'GET' && parts.length === 2) {
    return send(res, 200, { answers: group.answers, taken: group.taken });
  }

  // Friend: take the next free seat and get its offer.
  if (req.method === 'POST' && parts.length === 3 && parts[2] === 'join') {
    await readText(req);
    if (group.taken >= group.offers.length) return send(res, 409, { error: 'this room is full' });
    const seat = ++group.taken;
    return send(res, 200, { seat, offer: group.offers[seat - 1] });
  }

  // Friend: leave the answer for the seat it took.
  if (req.method === 'POST' && parts.length === 3 && parts[2] === 'answer') {
    const body = JSON.parse(await readText(req));
    const seat = body?.seat;
    if (!Number.isInteger(seat) || seat < 1 || seat > group.taken) return send(res, 400, { error: 'bad seat' });
    if (!validCode(body.answer)) return send(res, 400, { error: 'bad answer' });
    if (group.answers[seat - 1]) return send(res, 409, { error: 'this seat already has an answer' });
    group.answers[seat - 1] = body.answer;
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: 'not found' });
}

/** Make the server without starting it, so tests can run it on any port. */
export function createRoomServer() {
  return createServer(handle);
}

// Start listening only when this file is run directly.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createRoomServer().listen(PORT, () => {
    console.log(`Fight Friends room server listening on port ${PORT}`);
  });
}
