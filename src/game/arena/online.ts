// The online arena lobby. One player hosts. Up to three friends join. The
// host can fill empty places with computer fighters, and then starts the
// match. All computers then play the same arena match in step.
//
// The players form a star: each friend has one link, to the host. The host
// passes each friend's buttons on to the others (see net/group.ts).
//
// Nobody trusts the other side. The host checks each friend's fighter with
// the fairness check. Each friend checks every fighter and every level that
// the host sends before the match starts.
//
// Messages on the sure channel:
//   host to friend:  {k:'hello', v}                      the arena rules version
//   friend to host:  {k:'hello', v, char}                the version and the friend's fighter
//   host to friend:  {k:'lobby', fighters:[{name, char}]} who is in so far
//   host to friend:  {k:'start', chars, bots, seed, levels, target, scoreEvery, you}
//   host to friend:  {k:'bye', why, detail?}             why: 'version', 'char', 'full' or 'left'
// Button and hash messages ({k:'i'} and {k:'h'}) go on the fast channel.

import { checkLevel } from '../../arena/check';
import { levelFromCode, levelToCode } from '../../arena/levels';
import { cloneArena, createArena, hashArena, stepArena } from '../../arena/sim';
import {
  ARENA_RULES_VERSION,
  type ArenaConfig,
  type ArenaEvent,
  type ArenaState,
  type LevelDef,
} from '../../arena/types';
import { validateCharacter } from '../../balance/validate';
import { GroupSession, type RollbackGame } from '../../net/group';
import { hostRoom, joinRoom, type HostedRoom, type PeerLink } from '../../net/peer';
import { answerGroup, joinGroup, openGroup, roomServer, waitForGroupAnswers } from '../../net/rooms';
import { toRaw, type CharacterDef } from '../../sim/character';
import { roster } from '../roster';

export interface OnlineArena {
  session: GroupSession<ArenaState, ArenaEvent>;
  cfg: ArenaConfig;
  /** The look of each fighter, in fighter order. */
  chars: CharacterDef[];
  /** The fighter this computer plays. 0 is the host. */
  localPlayer: number;
}

/** Most fighters in one match: people and computers together. */
const MAX_FIGHTERS = 4;
/** One seat for each friend. */
const SEATS = 3;
const TARGET = 10;
const SCORE_EVERY = 5;
/** Most levels in one match. */
const MAX_LEVELS = 64;
const BOT_NAMES = ['', 'easy', 'normal', 'hard'];

const CSS = `
#arena-online { position: fixed; inset: 0; z-index: 20; display: none; overflow: auto;
  background: rgba(18,12,28,0.96); color: #f1e9ff; font: 14px "Courier New", monospace; }
#arena-online.open { display: block; }
#arena-online .wrap { max-width: 620px; margin: 0 auto; padding: 18px; }
#arena-online h1 { font-size: 22px; margin: 0 0 10px; color: #ffd43b; }
#arena-online h2 { font-size: 16px; margin: 16px 0 6px; color: #ffd43b; }
#arena-online p { margin: 8px 0; color: #b9a7d6; }
#arena-online b { color: #fff; }
#arena-online ol { margin: 6px 0; padding-left: 26px; color: #fff; }
#arena-online li { margin: 4px 0; }
#arena-online textarea { width: 100%; height: 84px; box-sizing: border-box; background: #2b1b3d; color: #fff;
  border: 2px solid #4a3163; font: 11px "Courier New", monospace; padding: 6px; word-break: break-all; }
#arena-online button { background: #ffd43b; color: #1a1423; border: 0; padding: 9px 12px; margin: 4px 4px 4px 0;
  font: bold 14px "Courier New", monospace; cursor: pointer; }
#arena-online button.plain { background: #4a3163; color: #fff; }
#arena-online button.small { padding: 3px 8px; margin: 0 0 0 8px; font-size: 12px; }
#arena-online button:disabled { opacity: 0.45; cursor: default; }
#arena-online .seat { border-top: 2px solid #4a3163; margin-top: 12px; padding-top: 4px; }
#arena-online .status { color: #ff5d8f; min-height: 20px; }
#arena-online .big { font-size: 52px; letter-spacing: 10px; color: #ffd43b; margin: 4px 0; }
#arena-online input { background: #2b1b3d; color: #fff; border: 2px solid #4a3163; padding: 8px;
  font: bold 28px "Courier New", monospace; width: 130px; text-transform: uppercase; letter-spacing: 6px; }
`;

/** A seat for one friend, on the host's side. */
interface Seat {
  /** 1 to 3. */
  slot: number;
  room: HostedRoom;
  /** The friend's fighter, after it passed the check. */
  char: CharacterDef | null;
  state: 'open' | 'connecting' | 'here' | 'closed';
  /** The friend's fighter number in the match, or -1. */
  fighter: number;
}

interface Computer {
  /** 1 easy, 2 normal, 3 hard. */
  level: number;
  char: CharacterDef;
}

interface Entry {
  name: string;
  char: CharacterDef;
  /** 0 for a person, 1 to 3 for a computer. */
  bot: number;
}

let root: HTMLDivElement | null = null;
/**
 * Goes up every time the lobby closes. Links, timers and waits from an
 * older lobby check it and do nothing.
 */
let gen = 0;
let role: 'none' | 'host' | 'friend' = 'none';
let localChar: CharacterDef | null = null;
let hostLevels: LevelDef[] = [];
let current: OnlineArena | null = null;
let busy = false;
let onStart: (match: OnlineArena) => void = () => {};
let onEnd: (reason: string) => void = () => {};

// The host's side.
let seats: Seat[] = [];
/** Friends who are in, in the order they came. */
let friends: Seat[] = [];
let computers: Computer[] = [];

// A friend's side.
let hostLink: PeerLink | null = null;

/** Fighters already checked, by their file text, so the start is quick. A check takes about a second. */
const checked = new Map<string, { character: CharacterDef | null; error: string }>();

function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Text from the other side, made safe to show: plain letters only, not too long. */
function plain(value: unknown, max = 160): string {
  return String(value ?? '')
    .replace(/[<>&"'`\\]/g, '')
    .slice(0, max);
}

function isInt(value: unknown, lo: number, hi: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= lo && value <= hi;
}

function parse(data: string): Record<string, unknown> | null {
  try {
    const msg: unknown = JSON.parse(data);
    return msg && typeof msg === 'object' && !Array.isArray(msg) ? (msg as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function show(html: string): void {
  if (root) root.innerHTML = `<div class="wrap"><h1>ARENA ONLINE</h1>${html}</div>`;
}

function status(text: string): void {
  const el = root?.querySelector('.status');
  if (el) el.textContent = text;
}

/** Check a fighter, or use the answer from an earlier check of the same file. */
function checkChar(raw: unknown): { character: CharacterDef | null; error: string } {
  let key: string;
  try {
    key = JSON.stringify(raw) ?? '';
  } catch {
    return { character: null, error: 'it could not be read' };
  }
  if (key.length > 50000) return { character: null, error: 'the file is too big' };
  const known = checked.get(key);
  if (known) return known;
  const report = validateCharacter(raw);
  const result =
    report.ok && report.character
      ? { character: report.character, error: '' }
      : { character: null, error: report.errors[0] ?? 'it could not be read' };
  if (checked.size > 64) checked.clear();
  checked.set(key, result);
  return result;
}

function arenaGame(cfg: ArenaConfig): RollbackGame<ArenaState, ArenaEvent> {
  return {
    create: () => createArena(cfg),
    clone: cloneArena,
    step: (s, inputs, events) => stepArena(s, cfg, inputs, events),
    hash: hashArena,
  };
}

/** Close every link and forget the lobby. */
function shutdown(closeAfter = 0): void {
  gen++;
  root?.classList.remove('open');
  const links = seats.map((s) => s.room.link);
  if (hostLink) links.push(hostLink);
  seats = [];
  friends = [];
  computers = [];
  hostLink = null;
  current = null;
  role = 'none';
  busy = false;
  const close = () => links.forEach((link) => link.close());
  // Wait a little first when a last message must still get out.
  if (closeAfter > 0) setTimeout(close, closeAfter);
  else close();
}

/** End the lobby or the match with a message for the player. */
function leave(reason: string): void {
  shutdown();
  onEnd(reason);
}

function menu(): void {
  show(`
    <p>You will fight as <b>${esc(localChar?.name ?? '')}</b>. One player hosts. Up to three friends join.
      ${
        roomServer
          ? 'The host gets a short room code to tell the others.'
          : 'The host sends each friend a code in any chat app. Each friend sends a reply code back.'
      }</p>
    <button id="ar-host">HOST A ROOM</button>
    <button id="ar-join">JOIN A ROOM</button>
    <button id="ar-close" class="plain">BACK (ESC)</button>
    <p class="status"></p>`);
}

/** Start the match on this computer. */
function begin(cfg: ArenaConfig, chars: CharacterDef[], localPlayer: number): void {
  const computerFighters = cfg.bots.flatMap((bot, i) => (bot > 0 ? [i] : []));
  let send: (data: string, to: number) => void;
  if (role === 'host') {
    const byFighter = new Map(friends.map((s) => [s.fighter, s.room.link]));
    send = (data, to) => byFighter.get(to)?.send(data);
  } else {
    const link = hostLink;
    send = (data) => link?.send(data);
  }
  const session = new GroupSession(arenaGame(cfg), cfg.players, localPlayer, send, computerFighters);
  current = { session, cfg, chars, localPlayer };
  root?.classList.remove('open');
  onStart(current);
}

// ---------------------------------------------------------------- the host

/** Everyone in the match so far: the host, the friends, then the computers. */
function entries(): Entry[] {
  if (!localChar) return [];
  return [
    { name: localChar.name, char: localChar, bot: 0 },
    ...friends.map((s) => ({ name: s.char!.name, char: s.char!, bot: 0 })),
    ...computers.map((c) => ({ name: `${c.char.name} (computer, ${BOT_NAMES[c.level]})`, char: c.char, bot: c.level })),
  ];
}

/** The host's levels as the friends will get them, without the ones that fail the level check. */
function playableLevels(): LevelDef[] {
  const levels: LevelDef[] = [];
  for (const def of hostLevels) {
    // Both sides must use the very same level, so the host uses it as sent.
    const sent = levelFromCode(levelToCode(def));
    if (sent && checkLevel(sent).ok) levels.push(sent);
    if (levels.length >= MAX_LEVELS) break;
  }
  return levels;
}

function renderFighters(): void {
  const list = root?.querySelector('#ar-players');
  if (!list || !root) return;
  const all = entries();
  const open = seats.filter((s) => s.state === 'open' || s.state === 'connecting').length;
  const rows = all.map((e, i) => {
    const remove =
      e.bot > 0 ? `<button class="plain small" data-remove="${i - 1 - friends.length}">REMOVE</button>` : '';
    return `<li>${esc(e.name)}${i === 0 ? ' (you)' : ''}${remove}</li>`;
  });
  const room =
    open === 0
      ? ''
      : all.length < MAX_FIGHTERS
        ? `Seats open for friends: ${open}.`
        : `Seats open for friends: ${open}. A friend who joins takes the place of a computer.`;
  list.innerHTML = `<ol>${rows.join('')}</ol><p>${room}</p>`;
  for (const b of root.querySelectorAll<HTMLButtonElement>('[data-bot]')) b.disabled = all.length >= MAX_FIGHTERS;
  const start = root.querySelector<HTMLButtonElement>('#ar-start');
  if (start) start.disabled = all.length < 2;
}

/** Hide the codes of a seat that is taken, or say that it is closed. */
function renderSeat(seat: Seat): void {
  const box = root?.querySelector<HTMLDivElement>(`#ar-seat-${seat.slot}`);
  if (!box) return;
  if (seat.state === 'here') box.style.display = 'none';
  else if (seat.state === 'closed') box.innerHTML = `<p><b>Friend ${seat.slot}.</b> This seat is closed.</p>`;
}

/** Tell the friends who is in. They check the fighters now, so the start is quick. */
function sendLobby(): void {
  const msg = JSON.stringify({ k: 'lobby', fighters: entries().map((e) => ({ name: e.name, char: toRaw(e.char) })) });
  for (const s of friends) s.room.link.send(msg, true);
}

function refuse(seat: Seat, why: 'version' | 'char' | 'full', detail = ''): void {
  seat.state = 'closed';
  const link = seat.room.link;
  link.send(JSON.stringify({ k: 'bye', why, detail }), true);
  setTimeout(() => link.close(), 500);
  renderSeat(seat);
  renderFighters();
}

function hostMessage(seat: Seat, data: string): void {
  const msg = parse(data);
  if (!msg) return;
  if (msg.k === 'i' || msg.k === 'h') {
    if (current && seat.fighter > 0) current.session.receive(data, seat.fighter);
    return;
  }
  if (msg.k !== 'hello' || current || seat.state === 'here' || seat.state === 'closed') return;
  // Everyone must run the same arena rules, or the match would drift apart.
  if (msg.v !== ARENA_RULES_VERSION) {
    const theirs = typeof msg.v === 'number' ? `version ${msg.v}` : 'an older version';
    refuse(seat, 'version');
    status(
      `Friend ${seat.slot} has ${theirs} of the arena and you have version ${ARENA_RULES_VERSION}. You both need the same one.`,
    );
    return;
  }
  // Never trust the other side's fighter: check it like any other.
  const report = validateCharacter(msg.char);
  if (!report.ok || !report.character) {
    const why = report.errors[0] ?? 'it could not be read';
    refuse(seat, 'char', why);
    status(`Friend ${seat.slot}'s fighter is not allowed: ${why}`);
    return;
  }
  // A friend takes the place of a computer when the match is full.
  if (entries().length >= MAX_FIGHTERS) computers.pop();
  if (entries().length >= MAX_FIGHTERS) {
    refuse(seat, 'full');
    return;
  }
  seat.char = report.character;
  seat.state = 'here';
  friends.push(seat);
  renderSeat(seat);
  renderFighters();
  sendLobby();
  status(`${report.character.name} joined.`);
}

function seatClosed(seat: Seat): void {
  const was = seat.state;
  if (was === 'closed') return;
  seat.state = 'closed';
  if (current) {
    if (seat.fighter > 0) friendLeft();
    return;
  }
  friends = friends.filter((s) => s !== seat);
  renderSeat(seat);
  renderFighters();
  if (was === 'here') {
    sendLobby();
    status(`${seat.char?.name ?? 'A friend'} left.`);
  } else {
    status(`The connection to friend ${seat.slot} was lost, or could not be made.`);
  }
}

/** A friend left during the match: it ends for everyone. */
function friendLeft(): void {
  const bye = JSON.stringify({ k: 'bye', why: 'left' });
  for (const s of friends) if (s.state === 'here') s.room.link.send(bye, true);
  shutdown(500);
  onEnd('A friend left the match.');
}

function wireSeat(seat: Seat, my: number): void {
  const link = seat.room.link;
  link.onOpen = () => {
    if (my !== gen) return;
    link.send(JSON.stringify({ k: 'hello', v: ARENA_RULES_VERSION }), true);
    status(`Friend ${seat.slot} is connected. Checking their fighter...`);
  };
  link.onMessage = (data) => {
    if (my === gen) hostMessage(seat, data);
  };
  link.onClose = () => {
    if (my === gen) seatClosed(seat);
  };
}

/** Finish connecting a seat with the friend's reply code. */
function acceptSeat(seat: Seat, reply: string, my: number): void {
  if (seat.state !== 'open') return;
  seat.state = 'connecting';
  status(`Connecting friend ${seat.slot}...`);
  seat.room.accept(reply).catch(() => {
    if (my !== gen || current) return;
    seat.state = 'open';
    status(`The reply code for friend ${seat.slot} does not work. Check that all of it was copied.`);
  });
}

function hostLobby(code: string | null): void {
  const codes = code
    ? `<p>Tell your friends this room code:</p>
       <p class="big">${esc(code)}</p>
       <p>They choose <b>Join a room</b> in the online arena and type it in.</p>`
    : `<p>Send each friend their own room code. Each friend sends a reply code back.</p>
       ${seats
         .map(
           (s) => `<div class="seat" id="ar-seat-${s.slot}">
             <p><b>Friend ${s.slot}.</b> Send this room code:</p>
             <textarea id="ar-code-${s.slot}" readonly>${esc(s.room.code)}</textarea>
             <button data-copy="ar-code-${s.slot}">COPY CODE</button>
             <p>Paste the reply code from this friend:</p>
             <textarea id="ar-reply-${s.slot}"></textarea>
             <button data-connect="${s.slot}">CONNECT</button>
           </div>`,
         )
         .join('')}`;
  show(`
    ${codes}
    <h2>FIGHTERS</h2>
    <div id="ar-players"></div>
    <p>Add a computer:
      <button class="plain" data-bot="1">EASY</button><button class="plain" data-bot="2">NORMAL</button><button class="plain" data-bot="3">HARD</button></p>
    <button id="ar-start">START</button>
    <button id="ar-close" class="plain">CANCEL</button>
    <p class="status">${code ? 'Waiting for friends...' : ''}</p>`);
  renderFighters();
}

async function host(): Promise<void> {
  if (busy) return;
  busy = true;
  role = 'host';
  const my = gen;
  show('<p class="status">Making a room...</p>');
  // One offer for each seat.
  const tries = await Promise.allSettled(Array.from({ length: SEATS }, () => hostRoom()));
  const made = tries.flatMap((t) => (t.status === 'fulfilled' ? [t.value] : []));
  if (my !== gen || made.length < SEATS) {
    for (const room of made) room.link.close();
    if (my === gen) {
      busy = false;
      menu();
      status('Could not make a room in this browser.');
    }
    return;
  }
  seats = made.map((room, i) => ({ slot: i + 1, room, char: null, state: 'open', fighter: -1 }));
  seats.forEach((seat) => wireSeat(seat, my));
  let code: string | null = null;
  if (roomServer) {
    try {
      code = await openGroup(made.map((room) => room.code));
    } catch {
      // The room server is not answering: carry on with long codes.
      code = null;
    }
    if (my !== gen) return;
  }
  busy = false;
  hostLobby(code);
  if (!code) return;
  const everyone = await waitForGroupAnswers(
    code,
    () => my === gen && !current,
    (slot, answer) => {
      const seat = seats[slot - 1];
      if (seat) acceptSeat(seat, answer, my);
    },
  );
  if (!everyone && my === gen && !current) {
    status('The room code ran out, or the room server stopped answering. Friends who are in can still play.');
  }
}

function addComputer(level: number): void {
  if (role !== 'host' || current || !localChar || !isInt(level, 1, 3)) return;
  if (entries().length >= MAX_FIGHTERS) return;
  // A look that nobody in the match has yet, when there is one.
  const used = new Set(entries().map((e) => e.char.name));
  const pool = roster.length > 0 ? roster : [localChar];
  const char = pool.find((c) => !used.has(c.name)) ?? pool[computers.length % pool.length];
  computers.push({ level, char });
  renderFighters();
  sendLobby();
}

function removeComputer(index: number): void {
  if (role !== 'host' || current || !isInt(index, 0, computers.length - 1)) return;
  computers.splice(index, 1);
  renderFighters();
  sendLobby();
}

function startAsHost(): void {
  if (role !== 'host' || current || busy) return;
  const all = entries();
  if (all.length < 2) {
    status('You need at least 2 fighters. Wait for a friend, or add a computer.');
    return;
  }
  const levels = playableLevels();
  if (levels.length === 0) {
    status('None of your levels pass the level check.');
    return;
  }
  friends.forEach((s, i) => (s.fighter = i + 1));
  const bots = all.map((e) => e.bot);
  // A fresh seed for every match, so the level order and the drops differ.
  const seed = (Date.now() & 0x7fffffff) | 1;
  const chars = all.map((e) => toRaw(e.char));
  const codes = levels.map(levelToCode);
  for (const s of friends) {
    const start = { k: 'start', chars, bots, seed, levels: codes, target: TARGET, scoreEvery: SCORE_EVERY, you: s.fighter };
    s.room.link.send(JSON.stringify(start), true);
  }
  // Close the seats nobody took.
  for (const s of seats) {
    if (s.state === 'here') continue;
    s.state = 'closed';
    s.room.link.close();
  }
  const cfg: ArenaConfig = { players: all.length, bots, levels, seed, target: TARGET, scoreEvery: SCORE_EVERY };
  begin(
    cfg,
    all.map((e) => e.char),
    0,
  );
}

// ------------------------------------------------------------ a friend

function friendLobby(): void {
  show(`
    <p>You are in! The host starts the match.</p>
    <h2>FIGHTERS</h2>
    <div id="ar-players"><p>...</p></div>
    <button id="ar-close" class="plain">LEAVE</button>
    <p class="status"></p>`);
}

function showFighters(list: unknown, my: number): void {
  const el = root?.querySelector('#ar-players');
  if (!Array.isArray(list) || list.length > MAX_FIGHTERS) return;
  const fighters = list.filter((f): f is Record<string, unknown> => !!f && typeof f === 'object');
  if (el) el.innerHTML = `<ol>${fighters.map((f) => `<li>${esc(plain(f.name, 60))}</li>`).join('')}</ol>`;
  // Check the fighters now, one at a time, so the page can still draw in between.
  fighters.forEach((f, i) => {
    setTimeout(() => {
      if (my === gen && !current) checkChar(f.char);
    }, 100 + i * 50);
  });
}

function startAsFriend(msg: Record<string, unknown>): void {
  const unreadable = () => leave('The host sent a match that this copy of the game cannot read.');
  const { chars, bots, seed, levels, target, scoreEvery, you } = msg;
  if (!Array.isArray(chars) || chars.length < 2 || chars.length > MAX_FIGHTERS) return unreadable();
  const players = chars.length;
  if (!Array.isArray(bots) || bots.length !== players || !bots.every((b) => isInt(b, 0, 3))) return unreadable();
  if (!isInt(you, 1, players - 1) || bots[you] !== 0 || bots[0] !== 0) return unreadable();
  if (!isInt(seed, 1, 0x7fffffff) || !isInt(target, 1, 99) || !isInt(scoreEvery, 1, 99)) return unreadable();
  if (!Array.isArray(levels) || levels.length < 1 || levels.length > MAX_LEVELS) return unreadable();

  const defs: LevelDef[] = [];
  for (const code of levels) {
    const def = typeof code === 'string' && code.length < 5000 ? levelFromCode(code) : null;
    if (!def) return unreadable();
    const report = checkLevel(def);
    if (!report.ok) return leave(`The host sent a level that is not allowed: ${report.errors[0]}`);
    defs.push(def);
  }
  const looks: CharacterDef[] = [];
  for (const raw of chars) {
    const result = checkChar(raw);
    if (!result.character) return leave(`The host sent a fighter that is not allowed: ${result.error}`);
    looks.push(result.character);
  }
  begin({ players, bots: bots as number[], levels: defs, seed, target, scoreEvery }, looks, you);
}

function friendMessage(data: string, my: number): void {
  const msg = parse(data);
  if (!msg) return;
  if (msg.k === 'i' || msg.k === 'h') {
    current?.session.receive(data, 0);
  } else if (msg.k === 'bye') {
    if (msg.why === 'left') leave('A friend left the match.');
    else if (msg.why === 'full') leave('That room is full.');
    else if (msg.why === 'char') leave(`The host did not let your fighter in: ${plain(msg.detail)}`);
    else if (msg.why === 'version') leave('The host has a different version of the arena. You both need the same one.');
    else leave('The host closed the room.');
  } else if (current) {
    // The lobby is over.
  } else if (msg.k === 'hello') {
    if (msg.v !== ARENA_RULES_VERSION) {
      const theirs = typeof msg.v === 'number' ? `version ${msg.v}` : 'an older version';
      leave(`The host has ${theirs} of the arena and you have version ${ARENA_RULES_VERSION}. You both need the same one.`);
    }
  } else if (msg.k === 'lobby') {
    showFighters(msg.fighters, my);
  } else if (msg.k === 'start') {
    startAsFriend(msg);
  }
}

function wireHost(link: PeerLink, my: number): void {
  const old = hostLink;
  hostLink = link;
  old?.close();
  link.onMessage = (data) => {
    if (my === gen && hostLink === link) friendMessage(data, my);
  };
  link.onOpen = () => {
    if (my !== gen || hostLink !== link || !localChar) return;
    link.send(JSON.stringify({ k: 'hello', v: ARENA_RULES_VERSION, char: toRaw(localChar) }), true);
    friendLobby();
    status('Connected! Waiting for the host to start...');
  };
  link.onClose = () => {
    if (my !== gen || hostLink !== link) return;
    hostLink = null;
    if (current) leave('The host left the match.');
    else status('The connection to the host was lost, or could not be made.');
  };
}

function join(byHand = false): void {
  role = 'friend';
  if (roomServer && !byHand) {
    show(`
      <p>Type the room code the host told you:</p>
      <input id="ar-short" maxlength="4" autocomplete="off" spellcheck="false">
      <button id="ar-go">JOIN</button>
      <button id="ar-long" class="plain">I HAVE A LONG CODE</button>
      <button id="ar-close" class="plain">CANCEL</button>
      <p class="status"></p>`);
    root?.querySelector<HTMLInputElement>('#ar-short')?.focus();
    return;
  }
  show(`
    <p><b>1.</b> Paste the room code the host sent you:</p>
    <textarea id="ar-code"></textarea>
    <button id="ar-make">MAKE REPLY CODE</button>
    <button id="ar-close" class="plain">CANCEL</button>
    <p class="status"></p>`);
}

/** Join with a short code from the room server. */
async function joinShort(): Promise<void> {
  if (busy || hostLink) return;
  const my = gen;
  const code = root?.querySelector<HTMLInputElement>('#ar-short')?.value ?? '';
  busy = true;
  status('Looking for the room...');
  try {
    let seat: { seat: number; offer: string };
    try {
      seat = await joinGroup(code);
    } catch (e) {
      if (my !== gen) return;
      const full = /full/i.test(e instanceof Error ? e.message : '');
      status(full ? 'That room is full.' : 'No room with that code. Check the letters, or ask the host to make a new room.');
      return;
    }
    if (my !== gen) return;
    const room = await joinRoom(seat.offer);
    if (my !== gen) {
      room.link.close();
      return;
    }
    wireHost(room.link, my);
    await answerGroup(code, seat.seat, room.reply);
    if (my === gen) status('Found it! Connecting...');
  } catch {
    if (my === gen) status('Could not join that room. Ask the host to make a new room.');
  } finally {
    if (my === gen) busy = false;
  }
}

/** Join with a long code, and make the reply code for the host. */
async function makeReply(): Promise<void> {
  if (busy) return;
  const my = gen;
  const code = root?.querySelector<HTMLTextAreaElement>('#ar-code')?.value ?? '';
  busy = true;
  status('Making a reply code...');
  try {
    const room = await joinRoom(code);
    if (my !== gen) {
      room.link.close();
      return;
    }
    wireHost(room.link, my);
    show(`
      <p><b>2.</b> Send this reply code back to the host:</p>
      <textarea id="ar-code" readonly>${esc(room.reply)}</textarea>
      <button data-copy="ar-code">COPY CODE</button>
      <button id="ar-close" class="plain">CANCEL</button>
      <p class="status">Waiting for the host to connect...</p>`);
  } catch {
    if (my === gen) status('That room code does not work. Check that all of it was copied.');
  } finally {
    if (my === gen) busy = false;
  }
}

// ------------------------------------------------------------ the page

function copy(id: string): void {
  const area = root?.querySelector<HTMLTextAreaElement>(`#${id}`);
  if (!area) return;
  void navigator.clipboard?.writeText(area.value).then(
    () => status('Copied.'),
    () => status('Could not copy. Select the code and copy it by hand.'),
  );
}

export function isArenaOnlineOpen(): boolean {
  return !!root?.classList.contains('open');
}

/** Leave the lobby or the online match. */
export function closeArenaOnline(): void {
  shutdown();
}

/**
 * Open the online arena lobby.
 * @param character the fighter this player brings
 * @param levels the levels of the match, if this player hosts
 */
export function openArenaOnline(character: CharacterDef, levels: LevelDef[]): void {
  if (!root) return;
  closeArenaOnline();
  localChar = character;
  hostLevels = levels.slice();
  root.classList.add('open');
  menu();
}

export function initArenaOnline(start: (match: OnlineArena) => void, end: (reason: string) => void): void {
  onStart = start;
  onEnd = end;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  root = document.createElement('div');
  root.id = 'arena-online';
  document.body.appendChild(root);
  root.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement).closest('button');
    if (!button) return;
    const { id, dataset } = button;
    if (id === 'ar-host') void host();
    else if (id === 'ar-join') join();
    else if (id === 'ar-long') join(true);
    else if (id === 'ar-go') void joinShort();
    else if (id === 'ar-make') void makeReply();
    else if (id === 'ar-start') startAsHost();
    else if (id === 'ar-close') closeArenaOnline();
    else if (dataset.bot) addComputer(Number(dataset.bot));
    else if (dataset.remove) removeComputer(Number(dataset.remove));
    else if (dataset.connect) {
      const seat = seats[Number(dataset.connect) - 1];
      const reply = root?.querySelector<HTMLTextAreaElement>(`#ar-reply-${dataset.connect}`)?.value ?? '';
      if (seat) acceptSeat(seat, reply, gen);
    } else if (dataset.copy) copy(dataset.copy);
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.target as HTMLElement).id === 'ar-short') void joinShort();
  });
}
