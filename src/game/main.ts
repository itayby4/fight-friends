// Starts the game: title screen with fighter and stage select, the match
// loop (on one computer or online), drawing, effects and sound.

import { makeRng } from '../balance/bot';
import { makeSmartBot } from '../balance/smartbot';
import { activeHitbox, createState, hurtbox, step, type MatchConfig } from '../sim/sim';
import { Winner, type SimEvent, type SimState } from '../sim/types';
import { playEvents, playMenuMove, playMenuStart, toggleMute, unlockAudio } from './audio';
import { initControls, isTyping, readInput, setInputBlocker } from './controls';
import { closeCreator, initCreator, isCreatorOpen } from './creator';
import { closeMaker, initMaker, isMakerBusy, isMakerOpen, openMaker } from './maker';
import { loadPacks } from './packs';
import { resetAnimation } from './animator';
import { resetClips, toggleVideoLook } from './clips';
import { clearCombos, trackCombos } from './combocounter';
import { addEffects, clearEffects, updateEffects } from './effects';
import {
  closeOnline,
  initOnline,
  isOnlineOpen,
  openOnline,
  rematch,
  type OnlineMatch,
} from './online';
import { drawFighterArt } from './puppet';
import { drawHelp, drawMatch, drawTitle, SCREEN_H, SCREEN_W, type TitleCard } from './render';
import { idlePose, poseOf } from './sprites';
import { rejected, roster } from './roster';
import { stages, type StageInfo } from './stages';
import { initTouch, isTouch, setTouchArena } from './touch';
import {
  arenaDebug,
  arenaDraw,
  arenaKeyDown,
  arenaOverlayOpen,
  arenaTick,
  closeArenaOverlays,
  enterArena,
  initArena,
  isArenaActive,
  leaveArena,
} from './arena/mode';

const TICK_MS = 1000 / 60;
/** Never run more than this many ticks in one frame, so a slow frame cannot snowball. */
const MAX_TICKS_PER_FRAME = 5;

/**
 * The picture is drawn at three times the game's size. The game still thinks
 * in 640x360 pixels, but detailed fighter art stays sharp.
 */
const RES = 3;

const canvas = document.getElementById('game') as HTMLCanvasElement;
canvas.width = SCREEN_W * RES;
canvas.height = SCREEN_H * RES;
const ctx = canvas.getContext('2d')!;
ctx.scale(RES, RES);
ctx.imageSmoothingEnabled = false;

/** Which fighter each of the four players has picked, as a position in the roster. */
const picks = [0, 1, 2, 3].map((i) => i % roster.length);
let stagePick = 0;
/** Items drop into local matches when on. */
let itemsOn = false;
/** The match being played, or the last one. Set below, once the player choices exist. */
let cfg = {} as MatchConfig;
let stage: StageInfo = stages[0];
let state: SimState | null = null;
/** The online match being played, if any. */
let online: OnlineMatch | null = null;
/** A message for the title screen, such as why an online match ended. */
let notice = '';
let debug = false;
let helpOpen = false;
let paused = false;
/** Every player's buttons for every tick of the last match, to watch it again. */
let recording: number[][] = [];
/** Which tick of the recording is playing, or -1 when not watching a replay. */
let replayAt = -1;
let frame = 0;

/** Who plays player 2: a person, or the computer at some strength. */
const CPU_LEVELS = [
  { label: '', mistakes: 0 },
  { label: 'EASY COMPUTER', mistakes: 65 },
  { label: 'NORMAL COMPUTER', mistakes: 40 },
  { label: 'HARD COMPUTER', mistakes: 12 },
];
// On a phone there is no room for a second player, so start against the computer.
let cpuLevel = isTouch ? 2 : 0;

/**
 * Players 3 and 4: off, the computer at some strength, or a person with a
 * gamepad (pads 3 and 4).
 */
const EXTRA_MODES = ['', 'EASY COMPUTER', 'NORMAL COMPUTER', 'HARD COMPUTER', 'GAMEPAD'];
const EXTRA_MISTAKES = [0, 65, 40, 12, 0];
const extraMode = [0, 0];

/** The players in the match, as their numbers on the title screen (0 to 3). */
function matchSlots(): number[] {
  const slots = [0, 1];
  if (extraMode[0] > 0) slots.push(2);
  if (extraMode[1] > 0) slots.push(3);
  return slots;
}

/** For each player in the match: a computer player, or null for a person. */
let cpus: (((s: SimState) => number) | null)[] = [];
/** The title screen number of each player in the match. */
let slotsInMatch: number[] = [0, 1];
cfg = makeConfig();
/** While developing: a computer for player 1 too, to watch two bots fight. */
let demoCpu: ((s: SimState) => number) | null = null;

function makeConfig(): MatchConfig {
  return {
    stage: stages[stagePick].def,
    chars: matchSlots().map((slot) => roster[picks[slot]]),
    items: itemsOn,
    // A new seed for every match; a replay reuses the same config, so the same drops.
    seed: (Date.now() & 0x7fffffff) | 1,
  };
}

function changePick(player: number, direction: number): void {
  picks[player] = (picks[player] + direction + roster.length) % roster.length;
  playMenuMove();
}

function changeStage(direction: number): void {
  stagePick = (stagePick + direction + stages.length) % stages.length;
  playMenuMove();
}

function startMatch(): void {
  cfg = makeConfig();
  stage = stages[stagePick];
  state = createState(cfg);
  paused = false;
  recording = [];
  replayAt = -1;
  slotsInMatch = matchSlots();
  const rng = makeRng(Date.now());
  cpus = slotsInMatch.map((slot, i) => {
    if (slot === 1 && cpuLevel > 0) return makeSmartBot(i, cfg, rng, CPU_LEVELS[cpuLevel].mistakes);
    const mode = slot >= 2 ? extraMode[slot - 2] : 0;
    if (mode >= 1 && mode <= 3) return makeSmartBot(i, cfg, rng, EXTRA_MISTAKES[mode]);
    return null;
  });
  demoCpu = null;
  notice = '';
  clearScene();
  playMenuStart();
}

/** Forget the effects, counters and animation memory of the last match. */
function clearScene(): void {
  clearEffects();
  clearCombos();
  resetAnimation();
  resetClips();
}

function backToTitle(): void {
  paused = false;
  if (online) closeOnline();
  online = null;
  state = null;
  clearScene();
}

/** Scale the canvas by a whole number so pixels stay sharp. */
function resize(): void {
  const fit = Math.min(window.innerWidth / SCREEN_W, window.innerHeight / SCREEN_H);
  // A window smaller than the game shrinks it to fit instead of cutting it off.
  const scale = fit >= 1 ? Math.floor(fit) : fit;
  canvas.style.width = `${SCREEN_W * scale}px`;
  canvas.style.height = `${SCREEN_H * scale}px`;
}

window.addEventListener('resize', resize);
resize();
initControls();
initTouch();

/** The saved characters changed, so a pick may point past the end. */
function fixPicks(): void {
  for (let i = 0; i < picks.length; i++) picks[i] = Math.min(picks[i], roster.length - 1);
}

initCreator(fixPicks);
initMaker(fixPicks, (name) => {
  // A new fighter: player 1 gets it at once.
  const at = roster.findIndex((c) => c.name === name);
  if (at >= 0) picks[0] = at;
  playMenuMove();
});
// The video frames of saved fighters come from the browser's database.
void loadPacks().then(fixPicks);
initOnline(
  (match) => {
    online = match;
    cfg = match.cfg;
    stage = stages[match.stageIndex];
    state = match.session.state;
    notice = '';
    clearScene();
    playMenuStart();
  },
  (reason) => {
    online = null;
    state = null;
    notice = reason;
    clearScene();
  },
);
setInputBlocker(() => isCreatorOpen() || isMakerOpen() || isOnlineOpen() || arenaOverlayOpen() || isArenaActive());

initArena({
  roster,
  toBrawl() {
    leaveArena();
    setTouchArena(false);
    fixPicks();
  },
  openPhotoMaker(done) {
    openMaker({ arena: true, onDone: done });
  },
  overlayOpen: () => isCreatorOpen() || isMakerOpen() || isOnlineOpen(),
});

/** Open the arena: the second way to play, with one hit and junk weapons. */
function openArenaMode(): void {
  if (online) closeOnline();
  online = null;
  state = null;
  helpOpen = false;
  clearScene();
  setTouchArena(true);
  enterArena();
}

window.addEventListener('keydown', (e) => {
  if (isCreatorOpen()) {
    if (e.code === 'Escape') closeCreator();
    return;
  }
  if (isMakerOpen()) {
    // While a fighter is being made, only the CLOSE button closes the screen, and it asks first.
    if (e.code === 'Escape' && !isMakerBusy()) closeMaker();
    return;
  }
  if (isOnlineOpen()) {
    if (e.code === 'Escape') closeOnline();
    return;
  }
  if (arenaOverlayOpen()) {
    if (e.code === 'Escape') closeArenaOverlays();
    return;
  }
  if (e.repeat || isTyping(e)) return;
  unlockAudio();
  if (isArenaActive()) {
    if (e.code === 'KeyM') toggleMute();
    else if (e.code === 'KeyB' || e.code === 'F1') {
      e.preventDefault();
      debug = !debug;
    } else arenaKeyDown(e);
    return;
  }
  if (e.code === 'Tab' && state === null && !helpOpen) {
    e.preventDefault();
    openArenaMode();
    return;
  }
  if (helpOpen) {
    // Any key closes the how-to-play page.
    helpOpen = false;
    return;
  }
  if (e.code === 'KeyI' && state === null) {
    helpOpen = true;
  } else if (e.code === 'KeyB' || e.code === 'F1') {
    e.preventDefault();
    debug = !debug;
  } else if (e.code === 'KeyM') {
    toggleMute();
  } else if (e.code === 'KeyV') {
    // Switch between video frames and the puppet, for fighters that have both.
    toggleVideoLook();
    playMenuMove();
  } else if (e.code === 'Escape') {
    backToTitle();
  } else if (state === null) {
    // Title screen: pick fighters and a stage, then start.
    if (e.code === 'KeyA') changePick(0, -1);
    else if (e.code === 'KeyD') changePick(0, 1);
    else if (e.code === 'ArrowLeft') changePick(1, -1);
    else if (e.code === 'ArrowRight') changePick(1, 1);
    else if (e.code === 'KeyW' || e.code === 'ArrowUp') changeStage(-1);
    else if (e.code === 'KeyS' || e.code === 'ArrowDown') changeStage(1);
    else if (e.code === 'KeyP') {
      cpuLevel = (cpuLevel + 1) % CPU_LEVELS.length;
      playMenuMove();
    } else if (e.code === 'KeyC') openMaker();
    else if (e.code === 'KeyO') openOnline(roster[picks[0]], stagePick, itemsOn);
    else if (e.code === 'KeyT') {
      itemsOn = !itemsOn;
      playMenuMove();
    } else if (e.code === 'Digit3' || e.code === 'Digit4') {
      const k = e.code === 'Digit3' ? 0 : 1;
      extraMode[k] = (extraMode[k] + 1) % EXTRA_MODES.length;
      playMenuMove();
    } else if (e.code === 'KeyZ') changePick(2, -1);
    else if (e.code === 'KeyX') changePick(2, 1);
    else if (e.code === 'Comma') changePick(3, -1);
    else if (e.code === 'Period') changePick(3, 1);
    else if (e.code === 'Enter') startMatch();
  } else if (e.code === 'KeyR' && state.winner !== Winner.None && !online) {
    // Watch the match again from the start.
    state = createState(cfg);
    replayAt = 0;
    clearScene();
  } else if (e.code === 'Enter' && state.winner !== Winner.None) {
    if (online) rematch();
    else startMatch();
  } else if (e.code === 'Enter' && !online) {
    // An online match cannot pause: the other player is still playing.
    paused = !paused;
  }
});

let last = performance.now();
let owed = 0;
const events: SimEvent[] = [];

/** One tick of the game: read the players' buttons and advance the fight. */
function tick(): void {
  frame++;
  if (isArenaActive()) {
    arenaTick();
    return;
  }
  events.length = 0;
  if (online) {
    // Online, this player always uses the player 1 keys.
    const session = online.session;
    session.update(readInput(0), events);
    state = session.finished ? session.confirmedState : session.state;
  } else if (state && !paused && state.winner === Winner.None) {
    let inputs: number[];
    if (replayAt >= 0) {
      // The fight is exact, so the same buttons replay the same match.
      inputs = recording[replayAt] ?? cfg.chars.map(() => 0);
      replayAt++;
    } else {
      const now = state;
      // Players 3 and 4 with a gamepad use pads 3 and 4.
      inputs = slotsInMatch.map((slot, i) => {
        if (i === 0 && demoCpu) return demoCpu(now);
        const bot = cpus[i];
        return bot ? bot(now) : readInput(slot);
      });
      recording.push(inputs);
    }
    step(state, inputs, cfg, events);
  }
  if (state) {
    addEffects(
      events,
      cfg.chars.map((c) => c.colors.trim),
      cfg.chars.map((c) => c.superName),
    );
    const now = state;
    playEvents(events, (player) => now.fighters[player]?.combo ?? 1);
    trackCombos(events, state);
  }
  updateEffects();
}

function draw(): void {
  if (isArenaActive()) {
    arenaDraw(ctx);
    return;
  }
  if (state) {
    const net = online
      ? {
          localPlayer: online.localPlayer,
          stalled: online.session.stalled,
          desynced: online.session.desynced,
        }
      : null;
    drawMatch(ctx, state, cfg, stage, debug, net, paused, replayAt >= 0, !online, frame);
  } else if (helpOpen) {
    drawHelp(ctx, stages[stagePick]);
  } else {
    const cards: TitleCard[] = matchSlots().map((slot) => {
      const mode = slot >= 2 ? EXTRA_MODES[extraMode[slot - 2]] : slot === 1 ? CPU_LEVELS[cpuLevel].label : '';
      const keys = ['A / D', 'LEFT / RIGHT', 'Z / X', ', / .'][slot];
      return { c: roster[picks[slot]], player: slot + 1, keys, who: mode ? `THE ${mode}` : 'A PERSON' };
    });
    const extraHint = isTouch
      ? 'P3 / P4: ADD COMPUTER PLAYERS'
      : '3 / 4: ADD PLAYER 3 OR 4 (COMPUTER OR GAMEPAD)    P: PLAYER 2';
    drawTitle(ctx, frame, cards, stages[stagePick], rejected.length, notice, itemsOn, extraHint);
    drawArenaBadge();
  }
}

/** A small sign on the title screen that points to the arena. */
function drawArenaBadge(): void {
  const label = isTouch ? 'NEW: ARENA (TAP ARENA)' : 'NEW: ARENA MODE   PRESS TAB';
  ctx.font = 'bold 9px "Courier New", monospace';
  const w = Math.ceil(ctx.measureText(label).width) + 12;
  const x = SCREEN_W - w - 6;
  const y = 6;
  ctx.fillStyle = '#1b1020';
  ctx.fillRect(x - 1, y - 1, w + 2, 16);
  ctx.fillStyle = Math.floor(frame / 30) % 2 ? '#ffb347' : '#ffd43b';
  ctx.fillRect(x, y, w, 14);
  ctx.fillStyle = '#1b1020';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + w / 2, y + 7);
}

function loop(now: number): void {
  owed += Math.min(now - last, TICK_MS * MAX_TICKS_PER_FRAME);
  last = now;
  while (owed >= TICK_MS) {
    owed -= TICK_MS;
    tick();
  }
  draw();
  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);

// For checking the game from the browser console while developing.
if (import.meta.env.DEV) {
  Object.assign(window, {
    __ff: {
      roster,
      rejected,
      // The drawing functions, for looking at fighters up close.
      art: { drawFighterArt, idlePose, poseOf, createState, activeHitbox, hurtbox },
      get cfg() {
        return cfg;
      },
      get state() {
        return state;
      },
      get online() {
        return online;
      },
      /** The arena match being played, if any. */
      get arena() {
        return arenaDebug();
      },
      openArena: () => openArenaMode(),
      /** Show fighter animation frame by frame (see animlab.ts). */
      async lab(pick = 0, only: string[] = [], columns = 10) {
        const lab = await import('./animlab');
        lab.showLab(roster[pick], only, columns);
      },
      /** The animation test: puppet against AI video frames. Also opens with ?animtest. */
      async compare(pick = 0) {
        (await import('./animlab')).showCompare(roster[pick]);
      },
      async hideLab() {
        (await import('./animlab')).hideLab();
      },
      /** Start a match between two computer players (picks are roster positions). */
      demo(p1 = 0, p2 = 1, stageIndex = 0, items = false, p3 = -1, p4 = -1) {
        itemsOn = items;
        picks[0] = p1;
        picks[1] = p2;
        extraMode[0] = p3 >= 0 ? 3 : 0;
        extraMode[1] = p4 >= 0 ? 3 : 0;
        if (p3 >= 0) picks[2] = p3;
        if (p4 >= 0) picks[3] = p4;
        stagePick = stageIndex;
        cpuLevel = 3;
        startMatch();
        demoCpu = makeSmartBot(0, cfg, makeRng(7), 12);
      },
      /** Run some ticks right now, then redraw. */
      advance(ticks: number) {
        for (let i = 0; i < ticks; i++) tick();
        draw();
      },
    },
  });
}

// "?arena" in the page address opens the arena at once.
if (location.search.includes('arena')) openArenaMode();

if (import.meta.env.DEV && location.search.includes('animtest')) {
  void import('./animlab').then((lab) => lab.showCompare(roster.find((c) => c.name === 'Scrapper') ?? roster[0]));
}
