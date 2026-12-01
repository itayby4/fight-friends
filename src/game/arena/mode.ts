// The arena mode of the game: its lobby, its matches (on one computer or
// online), the challenges and the help page. main.ts hands the keys, the ticks
// and the drawing to this file while the arena is open.

import { checkLevel } from '../../arena/check';
import { CHALLENGES, medalFor, type ChallengeDef } from '../../arena/challenges';
import { LEVELS } from '../../arena/levels';
import { cloneArena, createArena, stepArena } from '../../arena/sim';
import { ABtn, type ArenaConfig, type ArenaEvent, type ArenaState, type LevelDef } from '../../arena/types';
import type { CharacterDef } from '../../sim/character';
import { playArenaEvents, playMenuMove, playMenuStart } from '../audio';
import { isTouch } from '../touch';
import { addArenaEffects, clearArenaEffects, updateArenaEffects } from './effects';
import { clearTaps, DEVICE_NAMES, devicesNow, initArenaInput, padStart, readDevice } from './input';
import { loadSavedLevels } from './levelstore';
import { closeArenaOnline, initArenaOnline, isArenaOnlineOpen, openArenaOnline, type OnlineArena } from './online';
import {
  drawArena,
  drawArenaHelp,
  drawArenaLobby,
  drawChallengeMenu,
  drawChallengeResult,
  type ArenaView,
  type BayView,
} from './render';
import { PLAYER_COLORS } from './art';
import { closeWorkshop, initWorkshop, isWorkshopOpen, openWorkshop } from './workshop';

type Screen = 'lobby' | 'match' | 'help' | 'challenges';

interface Bay {
  kind: 'empty' | 'person' | 'computer';
  /** The fighter, as a position in the roster. */
  pick: number;
  device: string;
  /** The strength of a computer, 1 to 3. */
  level: number;
}

interface LocalMatch {
  cfg: ArenaConfig;
  chars: CharacterDef[];
  state: ArenaState;
  tags: string[];
  /** The device of each person fighter ('' for computers). */
  devices: string[];
  challenge: ChallengeDef | null;
  /** The level the workshop sent, to play it again. */
  single: LevelDef | null;
}

export interface ArenaHost {
  roster: CharacterDef[];
  /** Go back to the brawl. */
  toBrawl(): void;
  /** Open the photo fighter screens; call `done` with the new fighter's name. */
  openPhotoMaker(done: (name: string) => void): void;
  /** True while a screen of the brawl (the maker, the creator) is on top. */
  overlayOpen(): boolean;
}

const MEDAL_KEY = 'fight-friends-medals';

let host: ArenaHost | null = null;
let active = false;
let screen: Screen = 'lobby';
let helpFrom: Screen = 'lobby';
const bays: Bay[] = [
  { kind: 'person', pick: 0, device: 'kb1', level: 2 },
  { kind: 'computer', pick: 1, device: '', level: 2 },
  { kind: 'empty', pick: 2, device: '', level: 2 },
  { kind: 'empty', pick: 3, device: '', level: 2 },
];
let notice = '';
let noticeT = 0;
let match: LocalMatch | null = null;
let online: OnlineArena | null = null;
let onlineDevice = 'kb1';
let paused = false;
let frame = 0;
/** What each device held last tick, to see new presses in the lobby. */
const lastHeld: Record<string, number> = {};
let challengeSel = 0;
let result: { def: ChallengeDef; done: boolean; value: number; medal: number } | null = null;
const events: ArenaEvent[] = [];

function say(text: string): void {
  notice = text;
  noticeT = 240;
}

function rosterSize(): number {
  return Math.max(1, host?.roster.length ?? 1);
}

function charOf(pick: number): CharacterDef {
  const roster = host!.roster;
  return roster[((pick % roster.length) + roster.length) % roster.length];
}

function loadMedals(): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(MEDAL_KEY) ?? '{}') as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const def of CHALLENGES) {
      const m = Number(raw[def.id]);
      if (Number.isInteger(m) && m >= 0 && m <= 3) out[def.id] = m;
    }
    return out;
  } catch {
    return {};
  }
}

function saveMedal(id: string, medal: number): void {
  const all = loadMedals();
  if ((all[id] ?? 0) >= medal) return;
  all[id] = medal;
  try {
    localStorage.setItem(MEDAL_KEY, JSON.stringify(all));
  } catch {
    // No storage in this browser: the medal lasts until the page closes.
  }
}

function bestMedals(): number[] {
  const all = loadMedals();
  return CHALLENGES.map((def) => all[def.id] ?? 0);
}

/** The levels of a match: the built-in ones and the saved workshop levels that pass the check. */
function levelsNow(): LevelDef[] {
  const saved = loadSavedLevels().filter((l) => checkLevel(l).ok);
  return [...LEVELS, ...saved];
}

/** Move people and computers to the front, so fighter numbers match the bay colours. */
function packBays(): void {
  const filled = bays.filter((b) => b.kind !== 'empty');
  const empty = bays.filter((b) => b.kind === 'empty');
  bays.splice(0, bays.length, ...filled, ...empty);
}

function fighters(): Bay[] {
  return bays.filter((b) => b.kind !== 'empty');
}

// ------------------------------------------------------------------ starting things

function startLocal(levels: LevelDef[], single: LevelDef | null = null): void {
  packBays();
  let list = fighters();
  if (list.length < 2) {
    // A lone player gets a computer fighter, so a round can end.
    const free = bays.find((b) => b.kind === 'empty');
    if (free) {
      free.kind = 'computer';
      free.level = 2;
      free.pick = (list[0]?.pick ?? 0) + 1;
    }
    packBays();
    list = fighters();
  }
  const cfg: ArenaConfig = {
    players: list.length,
    bots: list.map((b) => (b.kind === 'computer' ? b.level : 0)),
    levels,
    seed: (Date.now() & 0x7fffffff) | 1,
    target: 10,
    scoreEvery: 5,
  };
  match = {
    cfg,
    chars: list.map((b) => charOf(b.pick)),
    state: createArena(cfg),
    tags: list.map((b, i) => (b.kind === 'computer' ? 'CPU' : `P${i + 1}`)),
    devices: list.map((b) => (b.kind === 'person' ? b.device : '')),
    challenge: null,
    single,
  };
  begin();
}

function startChallenge(def: ChallengeDef): void {
  const me = bays.find((b) => b.kind === 'person') ?? bays[0];
  const char = charOf(me.pick);
  const device = me.kind === 'person' ? me.device : 'kb1';
  if (def.match) {
    const rest = [1, 2, 3].map((k) => charOf(me.pick + k));
    const cfg: ArenaConfig = {
      players: 4,
      bots: [0, 3, 3, 3],
      levels: LEVELS,
      seed: (Date.now() & 0x7fffffff) | 1,
      target: 10,
      scoreEvery: 5,
    };
    match = {
      cfg,
      chars: [char, ...rest],
      state: createArena(cfg),
      tags: ['YOU', 'CPU', 'CPU', 'CPU'],
      devices: [device, '', '', ''],
      challenge: def,
      single: null,
    };
  } else {
    const cfg: ArenaConfig = {
      players: 1,
      bots: [0],
      levels: [def.level],
      seed: (Date.now() & 0x7fffffff) | 1,
      challenge: def.rules ?? undefined,
    };
    match = { cfg, chars: [char], state: createArena(cfg), tags: ['YOU'], devices: [device], challenge: def, single: null };
  }
  begin();
}

function begin(): void {
  screen = 'match';
  paused = false;
  result = null;
  online = null;
  clearArenaEffects();
  clearTaps();
  playMenuStart();
}

function toLobby(): void {
  if (online) closeArenaOnline();
  online = null;
  match = null;
  paused = false;
  result = null;
  screen = 'lobby';
  clearArenaEffects();
}

// ------------------------------------------------------------------ the lobby

function bayOf(device: string): Bay | undefined {
  return bays.find((b) => b.kind === 'person' && b.device === device);
}

function join(device: string): void {
  if (bayOf(device)) return;
  const free = bays.find((b) => b.kind === 'empty') ?? bays.find((b) => b.kind === 'computer');
  if (!free) return;
  const taken = new Set(fighters().map((b) => b.pick));
  let pick = 0;
  while (taken.has(pick) && pick < rosterSize()) pick++;
  Object.assign(free, { kind: 'person', device, pick: pick % rosterSize() });
  packBays();
  playMenuMove();
}

function leave(device: string): void {
  const bay = bayOf(device);
  if (!bay) return;
  bay.kind = 'empty';
  bay.device = '';
  packBays();
  playMenuMove();
}

/** The number keys: add a computer to a bay, change its strength, then take it away. */
function cycleComputer(index: number, nextFighter: boolean): void {
  const bay = bays[index];
  if (!bay || bay.kind === 'person') return;
  if (nextFighter && bay.kind === 'computer') {
    bay.pick = (bay.pick + 1) % rosterSize();
  } else if (bay.kind === 'empty') {
    bay.kind = 'computer';
    bay.level = 2;
    bay.pick = (fighters().length * 2 + 1) % rosterSize();
  } else if (bay.level === 2) bay.level = 3;
  else if (bay.level === 3) bay.level = 1;
  else bay.kind = 'empty';
  packBays();
  playMenuMove();
}

function lobbyTick(): void {
  for (const device of devicesNow()) {
    const now = readDevice(device);
    const before = lastHeld[device] ?? 0;
    lastHeld[device] = now;
    const fresh = now & ~before;
    if (!fresh) continue;
    const bay = bayOf(device);
    if (!bay) {
      if (fresh & ABtn.Use) join(device);
      continue;
    }
    if (fresh & ABtn.Left) bay.pick = (bay.pick - 1 + rosterSize()) % rosterSize();
    if (fresh & ABtn.Right) bay.pick = (bay.pick + 1) % rosterSize();
    if (fresh & (ABtn.Left | ABtn.Right)) playMenuMove();
    if (fresh & ABtn.Grab) leave(device);
    if (fresh & ABtn.Shout) playArenaEvents([{ type: 'shout', x: 0, y: 0, p: 0 }], () => pitchOf(charOf(bay.pick)));
  }
  for (const device of devicesNow()) if (padStart(device)) startLocal(levelsNow());
}

/** A voice pitch for a fighter, from its name. Only a sound. */
function pitchOf(c: CharacterDef): number {
  return 120 + (c.lookSeed % 480);
}

function lobbyKey(e: KeyboardEvent): void {
  const digit = /^Digit([1-4])$/.exec(e.code);
  if (digit) {
    cycleComputer(Number(digit[1]) - 1, e.shiftKey);
    return;
  }
  switch (e.code) {
    case 'Enter':
      if (fighters().length === 0) say('Press use (F or K) to join, or 1 to 4 for the computer.');
      else startLocal(levelsNow());
      break;
    case 'Tab':
    case 'Escape':
      e.preventDefault();
      host?.toBrawl();
      break;
    case 'KeyC':
      host?.openPhotoMaker((name) => {
        const at = host!.roster.findIndex((c) => c.name === name);
        const me = bays.find((b) => b.kind === 'person') ?? bays[0];
        if (at >= 0) {
          if (me.kind === 'empty') Object.assign(me, { kind: 'person', device: 'kb1' });
          me.pick = at;
          packBays();
        }
        say(`${name} is ready for the arena.`);
      });
      break;
    case 'KeyN':
      openWorkshop();
      break;
    case 'KeyQ':
      screen = 'challenges';
      playMenuMove();
      break;
    case 'KeyO': {
      const me = bays.find((b) => b.kind === 'person');
      onlineDevice = me?.device ?? 'kb1';
      openArenaOnline(charOf(me?.pick ?? 0), levelsNow());
      break;
    }
    case 'KeyI':
      helpFrom = 'lobby';
      screen = 'help';
      break;
  }
}

// ------------------------------------------------------------------ challenges

function challengeKey(e: KeyboardEvent): void {
  const best = bestMedals();
  const total = best.reduce((a, b) => a + b, 0);
  const n = CHALLENGES.length;
  if (e.code === 'Escape') {
    screen = 'lobby';
    return;
  }
  const moves: Record<string, number> = {
    ArrowLeft: -1,
    KeyA: -1,
    ArrowRight: 1,
    KeyD: 1,
    ArrowUp: -3,
    KeyW: -3,
    ArrowDown: 3,
    KeyS: 3,
  };
  if (e.code in moves) {
    challengeSel = (challengeSel + moves[e.code] + n) % n;
    playMenuMove();
    return;
  }
  if (e.code === 'Enter' || e.code === 'KeyF' || e.code === 'KeyK') {
    const def = CHALLENGES[challengeSel];
    if (total < def.needs) say(`${def.name} opens after ${def.needs} medals. You have ${total}.`);
    else startChallenge(def);
  }
}

/** Look at a running challenge and record the result when it ends. */
function checkChallenge(m: LocalMatch): void {
  const def = m.challenge;
  if (!def || result) return;
  const s = m.state;
  if (def.match) {
    if (s.phase !== 'match') return;
    const mine = s.fighters[0].score;
    const others = Math.max(...s.fighters.slice(1).map((f) => f.score));
    const done = s.winner === 0;
    const value = mine - others;
    result = { def, done, value, medal: medalFor(def, done, value) };
  } else {
    if (s.phase !== 'over' || !s.challenge) return;
    const done = s.challenge.done;
    const value = Math.round(s.challenge.time / 6) / 10;
    result = { def, done, value, medal: medalFor(def, done, value) };
  }
  if (result.medal > 0) saveMedal(def.id, result.medal);
}

// ------------------------------------------------------------------ the match

function matchKey(e: KeyboardEvent): void {
  if (result) {
    if (e.code === 'Enter') startChallenge(result.def);
    else if (e.code === 'Escape') {
      match = null;
      result = null;
      screen = 'challenges';
    }
    return;
  }
  if (e.code === 'Escape') {
    if (match?.challenge) {
      match = null;
      screen = 'challenges';
    } else toLobby();
    return;
  }
  if (e.code === 'Enter' && !online && match) {
    const phase = match.state.phase;
    if (phase === 'fight' || phase === 'end') paused = !paused;
  }
  if (e.code === 'KeyI' && paused) {
    helpFrom = 'match';
    screen = 'help';
  }
}

function matchTick(): void {
  events.length = 0;
  if (online) {
    online.session.update(readDevice(onlineDevice), events);
  } else if (match && !paused && !result) {
    const inputs = match.devices.map((d) => (d ? readDevice(d) : 0));
    stepArena(match.state, match.cfg, inputs, events);
    checkChallenge(match);
  }
  const chars = online ? online.chars : (match?.chars ?? []);
  if (events.length) {
    addArenaEffects(events, chars, PLAYER_COLORS);
    playArenaEvents(events, (p) => (chars[p] ? pitchOf(chars[p]) : 300));
  }
  updateArenaEffects(online ? online.session.state : (match?.state ?? null));
}

// ------------------------------------------------------------------ what main.ts calls

export function initArena(h: ArenaHost): void {
  host = h;
  initArenaInput(() => isWorkshopOpen() || isArenaOnlineOpen() || h.overlayOpen() || !active);
  initWorkshop({
    play(level) {
      active = true;
      startLocal([level], level);
    },
    changed() {
      say('Level saved. It is in the match levels now.');
    },
  });
  initArenaOnline(
    (m) => {
      online = m;
      match = null;
      screen = 'match';
      paused = false;
      result = null;
      clearArenaEffects();
      playMenuStart();
    },
    (reason) => {
      online = null;
      screen = 'lobby';
      say(reason);
    },
  );
}

export function isArenaActive(): boolean {
  return active;
}

/** True while a screen of the arena on top of the game takes the keys. */
export function arenaOverlayOpen(): boolean {
  return isWorkshopOpen() || isArenaOnlineOpen();
}

/** Escape on a screen of the arena: close it. */
export function closeArenaOverlays(): void {
  if (isWorkshopOpen()) closeWorkshop();
  if (isArenaOnlineOpen()) closeArenaOnline();
}

export function enterArena(): void {
  active = true;
  screen = 'lobby';
  for (const b of bays) b.pick = Math.min(b.pick, rosterSize() - 1);
  clearTaps();
  playMenuStart();
}

export function leaveArena(): void {
  toLobby();
  if (isWorkshopOpen()) closeWorkshop();
  active = false;
}

/** A key went down while the arena is open and no screen is on top. */
export function arenaKeyDown(e: KeyboardEvent): void {
  if (e.repeat) return;
  if (screen === 'help') {
    screen = helpFrom;
    return;
  }
  if (e.code === 'Tab') e.preventDefault();
  if (screen === 'lobby') lobbyKey(e);
  else if (screen === 'challenges') challengeKey(e);
  else if (screen === 'match') matchKey(e);
}

export function arenaTick(): void {
  frame++;
  if (noticeT > 0 && --noticeT === 0) notice = '';
  if (screen === 'lobby') lobbyTick();
  else if (screen === 'match') matchTick();
}

export function arenaDraw(ctx: CanvasRenderingContext2D): void {
  if (screen === 'help') {
    drawArenaHelp(ctx, isTouch);
    return;
  }
  if (screen === 'challenges') {
    drawChallengeMenu(ctx, bestMedals(), challengeSel, frame, notice);
    return;
  }
  if (screen === 'match' && (match || online)) {
    const state = online ? online.session.state : match!.state;
    const cfg = online ? online.cfg : match!.cfg;
    const chars = online ? online.chars : match!.chars;
    const view: ArenaView = {
      chars,
      tags: online ? chars.map((_, i) => (i === online!.localPlayer ? 'YOU' : `P${i + 1}`)) : match!.tags,
      frame,
      paused,
      net: online ? { local: online.localPlayer, stalled: online.session.stalled, desynced: online.session.desynced } : null,
      challenge: match?.challenge ?? null,
    };
    drawArena(ctx, state, cfg, view);
    if (result) {
      const best = loadMedals()[result.def.id] ?? 0;
      drawChallengeResult(ctx, result.def, result.done, result.value, result.medal, best, frame);
    }
    return;
  }
  const views: BayView[] = bays.map((b) => ({
    kind: b.kind,
    char: b.kind === 'empty' ? null : charOf(b.pick),
    device: DEVICE_NAMES[b.device] ?? b.device.toUpperCase(),
    level: b.level,
  }));
  const saved = loadSavedLevels().filter((l) => checkLevel(l).ok).length;
  const rules = `FIRST TO 10 · SCORES EVERY 5 ROUNDS · ${LEVELS.length} LEVELS${saved ? ` + ${saved} OF YOURS` : ''}`;
  drawArenaLobby(ctx, { bays: views, rules, notice, touch: isTouch, medals: bestMedals().reduce((a, b) => a + b, 0) }, frame);
}

/** For tests in the browser console: the match being played. */
export function arenaDebug(): { state: ArenaState | null; cfg: ArenaConfig | null; copy: () => ArenaState | null } {
  const state = online ? online.session.state : (match?.state ?? null);
  return { state, cfg: online ? online.cfg : (match?.cfg ?? null), copy: () => (state ? cloneArena(state) : null) };
}
