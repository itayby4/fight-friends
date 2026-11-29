// Starts the game: title screen with fighter and stage select, the match
// loop (on one computer or online), drawing, effects and sound.

import { makeRng } from '../balance/bot';
import { makeSmartBot } from '../balance/smartbot';
import { activeHitbox, createState, hurtbox, step, type MatchConfig } from '../sim/sim';
import { Winner, type SimEvent, type SimState } from '../sim/types';
import { playEvents, playMenuMove, playMenuStart, toggleMute, unlockAudio } from './audio';
import { initControls, isTyping, readInput, setInputBlocker } from './controls';
import { closeCreator, initCreator, isCreatorOpen, openCreator } from './creator';
import { resetAnimation } from './animator';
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
import { drawHelp, drawMatch, drawTitle, SCREEN_H, SCREEN_W } from './render';
import { idlePose, poseOf } from './sprites';
import { rejected, roster } from './roster';
import { stages, type StageInfo } from './stages';
import { initTouch, isTouch } from './touch';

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

/** Which fighter each player has picked, as a position in the roster. */
const picks = [0, Math.min(1, roster.length - 1)];
let stagePick = 0;
/** Items drop into local matches when on. */
let itemsOn = false;
let cfg: MatchConfig = makeConfig();
let stage: StageInfo = stages[0];
let state: SimState | null = null;
/** The online match being played, if any. */
let online: OnlineMatch | null = null;
/** A message for the title screen, such as why an online match ended. */
let notice = '';
let debug = false;
let helpOpen = false;
let paused = false;
/** Both players' buttons for every tick of the last match, to watch it again. */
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
let cpu: ((s: SimState) => number) | null = null;
/** While developing: a computer for player 1 too, to watch two bots fight. */
let demoCpu: ((s: SimState) => number) | null = null;

function makeConfig(): MatchConfig {
  return {
    stage: stages[stagePick].def,
    chars: [roster[picks[0]], roster[picks[1]]],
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
  const level = CPU_LEVELS[cpuLevel];
  cpu = cpuLevel > 0 ? makeSmartBot(1, cfg, makeRng(Date.now()), level.mistakes) : null;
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

initCreator(() => {
  // The saved characters changed, so a pick may point past the end.
  for (let i = 0; i < picks.length; i++) picks[i] = Math.min(picks[i], roster.length - 1);
});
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
setInputBlocker(() => isCreatorOpen() || isOnlineOpen());

window.addEventListener('keydown', (e) => {
  if (isCreatorOpen()) {
    if (e.code === 'Escape') closeCreator();
    return;
  }
  if (isOnlineOpen()) {
    if (e.code === 'Escape') closeOnline();
    return;
  }
  if (e.repeat || isTyping(e)) return;
  unlockAudio();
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
    } else if (e.code === 'KeyC') openCreator();
    else if (e.code === 'KeyO') openOnline(roster[picks[0]], stagePick, itemsOn);
    else if (e.code === 'KeyT') {
      itemsOn = !itemsOn;
      playMenuMove();
    }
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
      inputs = recording[replayAt] ?? [0, 0];
      replayAt++;
    } else {
      inputs = [demoCpu ? demoCpu(state) : readInput(0), cpu ? cpu(state) : readInput(1)];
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
    const chosen = [roster[picks[0]], roster[picks[1]]];
    drawTitle(ctx, frame, chosen, stages[stagePick], rejected.length, notice, CPU_LEVELS[cpuLevel].label, itemsOn);
  }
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
      demo(p1 = 0, p2 = 1, stageIndex = 0, items = false) {
        itemsOn = items;
        picks[0] = p1;
        picks[1] = p2;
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

if (import.meta.env.DEV && location.search.includes('animtest')) {
  void import('./animlab').then((lab) => lab.showCompare(roster.find((c) => c.name === 'Scrapper') ?? roster[0]));
}
