// A tiny room server for Fight Friends. It lets two players find each other
// with a short code like "KXPM" instead of swapping long codes by hand.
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
const MAX_BODY = 20000;
// No letters that look alike (I, O) or sound alike on the phone.
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/** @type {Map<string, { offer: string, answer: string | null, made: number }>} */
const rooms = new Map();

function newCode() {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) code += LETTERS[Math.floor(Math.random() * LETTERS.length)];
    if (!rooms.has(code)) return code;
  }
  return null;
}

function sweep() {
  const now = Date.now();
  for (const [code, room] of rooms) {
    if (now - room.made > ROOM_LIFE_MS) rooms.delete(code);
  }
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
      return send(res, 200, { name: 'fight-friends-rooms', rooms: rooms.size });
    }
    if (parts[0] !== 'rooms') return send(res, 404, { error: 'not found' });

    // Host: open a room with an offer, get a short code back.
    if (req.method === 'POST' && parts.length === 1) {
      const body = JSON.parse(await readText(req));
      if (!validCode(body.offer)) return send(res, 400, { error: 'bad offer' });
      if (rooms.size >= MAX_ROOMS) return send(res, 503, { error: 'server is full, try again soon' });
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
