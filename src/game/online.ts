// The online lobby: host a room or join one with a code, swap characters,
// and start a match that both computers play in step.
//
// Each side checks the other side's character with the same fairness check,
// so nobody can bring an unfair fighter into an online match.

import { RULES_VERSION } from '../sim/version';
import { validateCharacter } from '../balance/validate';
import { toRaw, type CharacterDef } from '../sim/character';
import type { MatchConfig } from '../sim/sim';
import { hostRoom, joinRoom, type PeerLink } from '../net/peer';
import { RollbackSession } from '../net/rollback';
import { answerRoom, findRoom, openRoom, roomServer, waitForAnswer } from '../net/rooms';
import { stages } from './stages';

export interface OnlineMatch {
  session: RollbackSession;
  cfg: MatchConfig;
  stageIndex: number;
  /** 0 for the host, 1 for the friend who joined. */
  localPlayer: number;
}

const CSS = `
#online { position: fixed; inset: 0; z-index: 20; display: none; overflow: auto;
  background: rgba(18,12,28,0.96); color: #f1e9ff; font: 14px "Courier New", monospace; }
#online.open { display: block; }
#online .wrap { max-width: 620px; margin: 0 auto; padding: 18px; }
#online h1 { font-size: 22px; margin: 0 0 10px; color: #ffd43b; }
#online p { margin: 8px 0; color: #b9a7d6; }
#online b { color: #fff; }
#online textarea { width: 100%; height: 84px; box-sizing: border-box; background: #2b1b3d; color: #fff;
  border: 2px solid #4a3163; font: 11px "Courier New", monospace; padding: 6px; word-break: break-all; }
#online button { background: #ffd43b; color: #1a1423; border: 0; padding: 9px 12px; margin: 4px 4px 4px 0;
  font: bold 14px "Courier New", monospace; cursor: pointer; }
#online button.plain { background: #4a3163; color: #fff; }
#online .status { color: #ff5d8f; min-height: 20px; }
#online .big { font-size: 52px; letter-spacing: 10px; color: #ffd43b; margin: 4px 0; }
#online input { background: #2b1b3d; color: #fff; border: 2px solid #4a3163; padding: 8px;
  font: bold 28px "Courier New", monospace; width: 130px; text-transform: uppercase; letter-spacing: 6px; }
`;

let root: HTMLDivElement | null = null;
let link: PeerLink | null = null;
let isHost = false;
let localChar: CharacterDef | null = null;
let remoteChar: CharacterDef | null = null;
let stageIndex = 0;
/** Items on or off, and the seed for their drops: chosen by the host. */
let itemsOn = false;
let seed = 1;
let current: OnlineMatch | null = null;
let onStart: (match: OnlineMatch) => void = () => {};
let onEnd: (reason: string) => void = () => {};

function show(html: string): void {
  if (root) root.innerHTML = `<div class="wrap"><h1>PLAY ONLINE</h1>${html}</div>`;
}

function status(text: string): void {
  const el = root?.querySelector('.status');
  if (el) el.textContent = text;
}

function menu(): void {
  show(`
    <p>You will fight as <b>${localChar?.name ?? ''}</b>. One of you hosts, the other joins.
      ${roomServer ? 'The host gets a short room code to tell the other.' : 'You swap two codes in any chat app, and then you are connected.'}</p>
    <button id="on-host">HOST A ROOM</button>
    <button id="on-join">JOIN A ROOM</button>
    <button id="on-close" class="plain">BACK (ESC)</button>
    <p class="status"></p>`);
}

function startMatch(): void {
  if (!link || !localChar || !remoteChar) return;
  const chars = isHost ? [localChar, remoteChar] : [remoteChar, localChar];
  const cfg: MatchConfig = { stage: stages[stageIndex].def, chars, items: itemsOn, seed };
  const activeLink = link;
  const session = new RollbackSession(cfg, isHost ? 0 : 1, (data) => activeLink.send(data));
  current = { session, cfg, stageIndex, localPlayer: isHost ? 0 : 1 };
  root?.classList.remove('open');
  onStart(current);
}

/** The host picks the match settings, tells the friend, and starts. */
function sendStart(): void {
  // A fresh seed for every match, so item drops differ but match on both sides.
  seed = (Date.now() & 0x7fffffff) | 1;
  link?.send(JSON.stringify({ k: 'start', stage: stageIndex, items: itemsOn, seed }), true);
  startMatch();
}

function handleMessage(data: string): void {
  let msg: Record<string, unknown>;
  try {
    msg = JSON.parse(data) as Record<string, unknown>;
  } catch {
    return;
  }
  if (msg.k === 'i' || msg.k === 'h') {
    current?.session.receive(data);
  } else if (msg.k === 'hello') {
    // Both sides must run the same rules, or the fight would drift apart.
    if (msg.v !== RULES_VERSION) {
      const theirs = typeof msg.v === 'number' ? `version ${msg.v}` : 'an older version';
      leave(`Your friend has ${theirs} of the game and you have version ${RULES_VERSION}. You both need the same one.`);
      return;
    }
    // Never trust the other side's character: check it like any other.
    const report = validateCharacter(msg.char);
    if (!report.ok || !report.character) {
      const why = report.errors[0] ?? 'it could not be read';
      leave(`Your friend's character is not allowed: ${why}`);
      return;
    }
    remoteChar = report.character;
    if (isHost) sendStart();
  } else if (msg.k === 'start' && !isHost) {
    const index = Number(msg.stage);
    stageIndex = Number.isInteger(index) && index >= 0 && index < stages.length ? index : 0;
    itemsOn = msg.items === true;
    seed = Number.isInteger(msg.seed) && (msg.seed as number) > 0 ? (msg.seed as number) : 1;
    startMatch();
  } else if (msg.k === 'again' && isHost && current?.session.finished) {
    rematch();
  }
}

function wire(next: PeerLink): void {
  link = next;
  next.onMessage = handleMessage;
  next.onOpen = () => {
    status('Connected! Starting...');
    next.send(JSON.stringify({ k: 'hello', v: RULES_VERSION, char: toRaw(localChar!) }), true);
  };
  next.onClose = () => {
    if (link !== next) return;
    link = null;
    const wasPlaying = current !== null;
    current = null;
    if (wasPlaying) onEnd('Your friend left the match.');
    else status('The connection was lost or could not be made.');
  };
}

function leave(reason: string): void {
  const old = link;
  link = null;
  current = null;
  old?.close();
  onEnd(reason);
}

async function host(): Promise<void> {
  isHost = true;
  show('<p class="status">Making a room...</p>');
  try {
    const room = await hostRoom();
    wire(room.link);
    if (roomServer) {
      // With a room server, a short code is all the friend needs.
      try {
        const code = await openRoom(room.code);
        show(`
          <p>Tell your friend this room code:</p>
          <p class="big">${code}</p>
          <p>They press O, choose <b>Join a room</b>, and type it in.</p>
          <button id="on-close" class="plain">CANCEL</button>
          <p class="status">Waiting for your friend...</p>`);
        const mine = room.link;
        const answer = await waitForAnswer(code, () => link === mine && isOnlineOpen());
        if (answer) await room.accept(answer);
        else if (link === mine && isOnlineOpen()) status('The room closed. Go back and host again.');
        return;
      } catch {
        // The room server is not answering: carry on with long codes.
      }
    }
    show(`
      <p><b>1.</b> Send this room code to your friend:</p>
      <textarea id="on-code" readonly>${room.code}</textarea>
      <button id="on-copy">COPY CODE</button>
      <p><b>2.</b> Paste the reply code your friend sends back:</p>
      <textarea id="on-reply"></textarea>
      <button id="on-connect">CONNECT</button>
      <button id="on-close" class="plain">CANCEL</button>
      <p class="status"></p>`);
    root!.querySelector('#on-connect')!.addEventListener('click', () => {
      const reply = (root!.querySelector('#on-reply') as HTMLTextAreaElement).value;
      status('Connecting...');
      room.accept(reply).catch(() => status('That reply code does not work. Check you copied all of it.'));
    });
  } catch {
    menu();
    status('Could not make a room in this browser.');
  }
}

/** Join with a short code from the room server. */
function joinWithShortCode(): void {
  show(`
    <p>Type the room code your friend told you:</p>
    <input id="on-short" maxlength="4" autocomplete="off" spellcheck="false">
    <button id="on-go">JOIN</button>
    <button id="on-long" class="plain">I HAVE A LONG CODE</button>
    <button id="on-close" class="plain">CANCEL</button>
    <p class="status"></p>`);
  root!.querySelector('#on-long')!.addEventListener('click', () => void join(true));
  root!.querySelector('#on-go')!.addEventListener('click', async () => {
    const code = (root!.querySelector('#on-short') as HTMLInputElement).value;
    status('Looking for the room...');
    try {
      const offer = await findRoom(code);
      const room = await joinRoom(offer);
      wire(room.link);
      await answerRoom(code, room.reply);
      status('Found it! Connecting...');
    } catch {
      status('No room with that code. Check the letters, or ask your friend to host again.');
    }
  });
}

async function join(byHand = false): Promise<void> {
  isHost = false;
  if (roomServer && !byHand) {
    joinWithShortCode();
    return;
  }
  show(`
    <p><b>1.</b> Paste the room code your friend sent you:</p>
    <textarea id="on-code"></textarea>
    <button id="on-make">MAKE REPLY CODE</button>
    <button id="on-close" class="plain">CANCEL</button>
    <p class="status"></p>`);
  root!.querySelector('#on-make')!.addEventListener('click', async () => {
    const code = (root!.querySelector('#on-code') as HTMLTextAreaElement).value;
    status('Making a reply code...');
    try {
      const room = await joinRoom(code);
      wire(room.link);
      show(`
        <p><b>2.</b> Send this reply code back to your friend:</p>
        <textarea id="on-code" readonly>${room.reply}</textarea>
        <button id="on-copy">COPY CODE</button>
        <button id="on-close" class="plain">CANCEL</button>
        <p class="status">Waiting for your friend to connect...</p>`);
    } catch {
      status('That room code does not work. Check you copied all of it.');
    }
  });
}

/** Start another match with the same friend. */
export function rematch(): void {
  if (!link || !current?.session.finished) return;
  if (isHost) {
    sendStart();
  } else {
    link.send(JSON.stringify({ k: 'again' }), true);
  }
}

export function isOnlineOpen(): boolean {
  return !!root?.classList.contains('open');
}

/** Leave the lobby or the online match. */
export function closeOnline(): void {
  root?.classList.remove('open');
  const old = link;
  link = null;
  current = null;
  old?.close();
}

export function openOnline(character: CharacterDef, stage: number, items = false): void {
  if (!root) return;
  closeOnline();
  localChar = character;
  remoteChar = null;
  stageIndex = stage;
  itemsOn = items;
  root.classList.add('open');
  menu();
}

export function initOnline(start: (match: OnlineMatch) => void, end: (reason: string) => void): void {
  onStart = start;
  onEnd = end;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  root = document.createElement('div');
  root.id = 'online';
  document.body.appendChild(root);
  root.addEventListener('click', (e) => {
    const id = (e.target as HTMLElement).id;
    if (id === 'on-host') void host();
    else if (id === 'on-join') void join();
    else if (id === 'on-close') closeOnline();
    else if (id === 'on-copy') {
      const text = (root!.querySelector('#on-code') as HTMLTextAreaElement).value;
      void navigator.clipboard?.writeText(text).then(
        () => status('Copied.'),
        () => status('Could not copy. Select the code and copy it by hand.'),
      );
    }
  });
}
