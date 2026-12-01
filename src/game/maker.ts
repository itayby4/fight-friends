// "Make a fighter": the screens behind the C key.
//
//   start   two cards: from a photo, or by hand. The saved fighters below.
//   photo   a name, a photo, one button.
//   wait    the forge server works for some minutes. The screen shows each
//           step, the fighter as soon as it has a body, and every move as
//           soon as it is filmed.
//   done    the finished fighter on a small practice stage with the real
//           controls, its moves, and a PLAY button.
//
// The form with every number (creator.ts) opens on top of this, for players
// who want it.
//
// The arena opens the same screens with openMaker({ arena: true }). In the
// arena every body is the same, so an arena fighter is only its look: the
// forge makes the look and the puppet parts and films no video (about 5
// credits). There are no stats screens, and PLAY goes back to the arena. The
// fighter is saved like any other. Its moves can be filmed later: the brawl's
// list of saved fighters then has a FILM MOVES button.

import { CLIPS, type ClipKey, type ClipMeta, type ForgeInfo, type JobView } from '../forge/job';
import { loadCharacter, STAT_MAX, STAT_NAMES, type CharacterDef } from '../sim/character';
import { drawClipFighter, setClipPack } from './clips';
import { isTyping } from './controls';
import { isCreatorOpen, openCreator, openCreatorWith } from './creator';
import { packOf, savePack, type ClipPack } from './packs';
import { createPractice, isPracticeKey, type Practice } from './practice';
import { fetchStrip, filmAgain, forgeInfo, forgeServer, NO_SERVER, PhotoError, readFighter, shrinkPhoto, startFighter } from './photo';
import { drawFighterArt, setPartsSheet } from './puppet';
import { deleteSaved, loadSaved, roster, saveCharacter, savedPicture } from './roster';
import { idlePose } from './sprites';

type Raw = Record<string, unknown>;
type Screen = 'start' | 'photo' | 'wait' | 'done' | 'failed';

/** Where the id of a running job is kept, so a reload of the page does not lose a paid fighter. */
const JOB_KEY = 'fight-friends-job';
/**
 * Saved fighters whose moves are not all filmed: the name and the id of the
 * job on the forge server. The forge can film the missing moves later.
 */
const LATER_KEY = 'fight-friends-film-later';
/** How much each step counts in the progress bar. The filming is most of the wait. */
const WEIGHT: Record<string, number> = { look: 8, body: 9, pose: 5, film: 72, cut: 6 };
/** The steps of a job that films no clips. */
const PUPPET_STEPS: readonly string[] = ['look', 'body', 'pose'];
const TIPS = [
  'Attacks beat grabs, grabs beat shields, and shields beat attacks.',
  'Every fighter gets the same 100 points. Yours is as strong as all the others.',
  'When an attack hits, press attack again with another direction to chain a combo.',
  'Hold jump for a full jump. Tap it for a short hop.',
  'Fall next to the edge of the stage to hang on. Then climb up or jump back.',
  'Hit and get hit to fill the super meter. Then press attack and special together.',
  'While you shield, tap left or right to roll away.',
  'Your fighter is fair by design: strong attacks are slow, and fast attacks are weak.',
];
const ARENA_TIPS = [
  'In the arena, one hit takes a fighter out. Be the last one standing.',
  'Everyone starts with empty hands. Run for the junk on the level.',
  'A pipe bomb goes off in your hands too. Throw it fast.',
  'A bucket on your head stops one shot.',
  'A thrown crate knocks a fighter over.',
  'The first to win ten rounds wins the match.',
];

const CSS = `
#maker { position: fixed; inset: 0; z-index: 19; display: none; overflow: auto;
  background: #140d20; color: #f1e9ff; font: 15px/1.45 "Courier New", monospace; }
#maker.open { display: block; }
#maker .page { max-width: 1120px; margin: 0 auto; padding: 22px 22px 40px; }
#maker .top { display: flex; align-items: baseline; gap: 16px; margin-bottom: 18px; }
#maker h1 { font-size: 34px; line-height: 1.1; margin: 0; color: #ffd43b; letter-spacing: 1px; flex: 1; }
#maker h2 { font-size: 15px; margin: 26px 0 10px; color: #b9a7d6; letter-spacing: 2px; font-weight: normal; }
#maker .sub { color: #b9a7d6; margin: 6px 0 0; }
#maker button { font: bold 15px "Courier New", monospace; cursor: pointer; border: 0; padding: 10px 14px;
  background: #3a2752; color: #fff; }
#maker button:hover { background: #4d3470; }
#maker button.go { background: #ffd43b; color: #1a1423; font-size: 20px; padding: 16px 22px; box-shadow: 0 5px 0 #b8860b; }
#maker button.go:hover { background: #ffe066; }
#maker button.go:active { transform: translateY(3px); box-shadow: 0 2px 0 #b8860b; }
#maker button:disabled { opacity: 0.35; cursor: default; box-shadow: none; }
#maker button.quiet { background: none; color: #b9a7d6; padding: 6px 8px; }
#maker button.quiet:hover { color: #fff; background: none; }
#maker canvas { image-rendering: pixelated; display: block; }
#maker .note { color: #b9a7d6; font-size: 13px; }
#maker .warn { color: #ffa94d; }
#maker .bad { color: #ff8787; min-height: 22px; margin-top: 10px; }

/* start */
#maker .cards { display: grid; grid-template-columns: 1.5fr 1fr; gap: 18px; }
#maker .card { background: #22163a; border: 3px solid #3a2752; padding: 0; text-align: left; color: inherit;
  display: flex; flex-direction: column; cursor: pointer; font: inherit; }
#maker .card:hover { border-color: #ffd43b; background: #2a1b47; }
#maker .card.main { border-color: #ff5d8f; }
#maker .card canvas { width: 100%; background: #1a1128; }
#maker .card .text { padding: 16px 18px 18px; }
#maker .card .title { font-size: 26px; font-weight: bold; color: #fff; }
#maker .card.main .title { color: #ffd43b; }
#maker .card .line { color: #cdbfe6; margin-top: 6px; font-size: 15px; font-weight: normal; }
#maker .card .tag { display: inline-block; background: #ff5d8f; color: #fff; font-size: 12px; padding: 2px 8px; margin-bottom: 8px; font-weight: bold; }
#maker .mine { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
#maker .mine .f { background: #22163a; border: 3px solid #3a2752; padding: 8px; text-align: center; }
#maker .mine canvas { width: 100%; background: #1a1128; }
#maker .mine .n { font-weight: bold; margin: 6px 0 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* photo */
#maker .two { display: grid; grid-template-columns: 1fr 1fr; gap: 26px; align-items: start; }
#maker .drop { border: 3px dashed #6b4f93; background: #1c1230; min-height: 420px; display: flex; flex-direction: column;
  align-items: center; justify-content: center; text-align: center; cursor: pointer; padding: 18px; }
#maker .drop:hover, #maker .drop.over { border-color: #ffd43b; background: #241740; }
#maker .drop.has { border-style: solid; border-color: #51cf66; padding: 0; position: relative; }
#maker .drop img { max-width: 100%; max-height: 520px; display: block; }
#maker .drop .big { font-size: 24px; font-weight: bold; color: #fff; margin: 14px 0 4px; }
#maker .drop .change { position: absolute; right: 10px; bottom: 10px; }
#maker .num { display: flex; gap: 14px; margin-bottom: 22px; }
#maker .num .n { flex: none; width: 38px; height: 38px; background: #ff5d8f; color: #fff; font-size: 22px; font-weight: bold;
  display: flex; align-items: center; justify-content: center; }
#maker .num.ok .n { background: #51cf66; color: #10240f; }
#maker .num .t { font-size: 20px; font-weight: bold; color: #fff; }
#maker .num .b { flex: 1; }
#maker input[type=text] { width: 100%; box-sizing: border-box; background: #1c1230; color: #fff; border: 3px solid #6b4f93;
  padding: 10px 12px; font: bold 22px "Courier New", monospace; margin-top: 8px; }
#maker input[type=text]:focus { outline: none; border-color: #ffd43b; }
#maker ul { margin: 8px 0 0; padding-left: 20px; color: #cdbfe6; }

/* wait and done */
#maker .bar { height: 22px; background: #22163a; border: 3px solid #3a2752; margin: 14px 0 6px; }
#maker .bar div { height: 100%; width: 0; background: linear-gradient(90deg, #ff5d8f, #ffd43b); transition: width 0.8s linear; }
#maker .barline { display: flex; justify-content: space-between; color: #cdbfe6; }
#maker .barline b { color: #fff; font-size: 18px; }
#maker .hero { background: #1a1128; border: 3px solid #3a2752; }
#maker .hero canvas { width: 100%; }
#maker .herocap { padding: 10px 14px; border-top: 3px solid #3a2752; min-height: 24px; color: #ffd43b; font-weight: bold; }
#maker .story { margin-top: 14px; min-height: 70px; }
#maker .story .idea { font-size: 17px; color: #fff; }
#maker .story .sw { margin-top: 8px; color: #cdbfe6; }
#maker .story .sw b { color: #51cf66; }
#maker .story .sw b.w { color: #ffa94d; }
#maker .steps { margin: 0 0 18px; padding: 0; list-style: none; }
#maker .steps li { display: flex; gap: 12px; align-items: center; padding: 7px 0; color: #7d6a9c; font-size: 16px; }
#maker .steps .dot { flex: none; width: 22px; height: 22px; background: #2c1e45; display: flex; align-items: center; justify-content: center;
  font-weight: bold; font-size: 14px; color: #140d20; }
#maker .steps li.work { color: #fff; font-weight: bold; }
#maker .steps li.work .dot { background: #ffd43b; animation: maker-blink 1s steps(2) infinite; }
#maker .steps li.done { color: #cdbfe6; }
#maker .steps li.done .dot { background: #51cf66; }
#maker .steps .count { margin-left: auto; color: #ffd43b; font-weight: bold; }
@keyframes maker-blink { 50% { opacity: 0.35; } }
#maker .tiles { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
#maker .tile { background: #1c1230; border: 3px solid #2c1e45; padding: 0; color: #7d6a9c; text-align: center; cursor: default;
  font: 12px "Courier New", monospace; min-width: 0; overflow: hidden; }
#maker .tile canvas { width: 100%; background: #1a1128; }
#maker .tile .l { padding: 4px 4px 0; font-weight: bold; }
#maker .tile .m { padding: 0 4px 5px; min-height: 15px; color: #7d6a9c; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#maker .tile.work { border-color: #ffd43b; color: #ffd43b; animation: maker-blink 1.2s steps(2) infinite; }
#maker .tile.done { border-color: #3a2752; color: #fff; cursor: pointer; animation: none; }
#maker .tile.done .m { color: #ffd43b; }
#maker .tile.done:hover, #maker .tile.on { border-color: #ff5d8f; }
#maker .tile.skip { opacity: .5; }
#maker .tile.skip.can { opacity: 1; border-style: dashed; border-color: #ffd43b; color: #fff; cursor: pointer; }
#maker .tile.skip.can:hover { border-color: #ff5d8f; }
#maker .tile.skip.can .m { color: #ffd43b; }
#maker .tile.skip .m { color: #b9a7d6; }
#maker .keys { margin-top: 10px; padding: 10px 14px; background: #22163a; color: #cdbfe6; font-size: 13px; line-height: 2; }
#maker .keys b { color: #ffd43b; margin-right: 8px; }
#maker .keys span { white-space: nowrap; margin-right: 10px; }
#maker .keys kbd { display: inline-block; min-width: 12px; padding: 0 6px; margin: 0 2px; border: 2px solid #6d55a0; border-bottom-width: 4px; background: #1a1128; color: #fff; font: inherit; font-weight: bold; line-height: 1.5; text-align: center; }
#maker .keys .more { color: #b9a7d6; font-size: 12px; line-height: 1.9; }
#maker .tip { margin-top: 20px; padding: 12px 14px; background: #22163a; border-left: 5px solid #ff5d8f; color: #cdbfe6; }
#maker .tip b { color: #ff5d8f; }
#maker .stats { display: grid; grid-template-columns: auto 1fr auto; gap: 5px 10px; align-items: center; margin-top: 14px; }
#maker .stats .track { height: 12px; background: #2c1e45; }
#maker .stats .track div { height: 100%; background: #ffd43b; }
#maker .stats .k { color: #cdbfe6; }
#maker .actions { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-top: 22px; }
#maker .fair { display: inline-block; background: #51cf66; color: #10240f; font-weight: bold; padding: 3px 10px; font-size: 14px; }

@media (max-width: 820px) {
  #maker .cards, #maker .two { grid-template-columns: 1fr; }
  #maker .tiles { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  #maker h1 { font-size: 26px; }
}
`;

let root: HTMLDivElement | null = null;
let screen: Screen = 'start';
let onChange: () => void = () => {};
let onPlay: (name: string) => void = () => {};
/** True when the arena opened the screens. */
let arena = false;
/** The arena's PLAY: called with the name of the saved fighter. */
let onArenaDone: ((name: string) => void) | null = null;
/** True when the job films no clips: only the look and the puppet parts. */
let noFilm = false;
/** A line for the start screen, when FILM MOVES did not work. */
let startNote = '';

let info: ForgeInfo | null = null;
let infoAsked = false;
let fighterName = '';
/** The photo the player picked, made small, as a data address. */
let photo: string | null = null;
let photoImage: HTMLImageElement | null = null;
let problem = '';

let jobId: string | null = null;
let job: JobView | null = null;
let startedAt = 0;
let pollTimer = 0;
/** The fighter of the job, for drawing. */
let character: CharacterDef | null = null;
/** The strips that arrived: the file, and a picture of it for drawing. */
/** The strip of each action that is here, with the numbers that belong to this strip. */
const strips = new Map<ClipKey, { blob: Blob; img: HTMLImageElement; url: string; meta: ClipMeta; take: number }>();
/** The practice stage of the ready screen: the fighter with the real controls. */
let practice: Practice | null = null;

/** The take of each action that was asked for. A second take replaces the first. */
const asked = new Map<ClipKey, number>();
/** The move the big picture plays. */
let heroClip: ClipKey | null = null;
let heroPicked = false;
let tick = 0;

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function $(selector: string): HTMLElement | null {
  return root?.querySelector(selector) ?? null;
}

/** The saved fighters whose moves the forge can still film: name -> job id. */
function laterJobs(): Record<string, string> {
  try {
    const map: unknown = JSON.parse(localStorage.getItem(LATER_KEY) ?? '{}');
    if (typeof map !== 'object' || map === null || Array.isArray(map)) return {};
    return Object.fromEntries(Object.entries(map).filter(([, id]) => typeof id === 'string')) as Record<string, string>;
  } catch {
    return {};
  }
}

/** Keep the job of a saved fighter that has moves to film, or forget it (id null). */
function rememberLater(name: string, id: string | null): void {
  const map = laterJobs();
  if (id) map[name] = id;
  else delete map[name];
  try {
    localStorage.setItem(LATER_KEY, JSON.stringify(map));
  } catch {
    // Without storage the moves cannot be filmed later. The fighter itself is saved.
  }
}

/** True when a job films no clips: every action is 'skip' from the start. */
function puppetOnly(view: JobView): boolean {
  return view.clips.every((c) => c.state === 'skip');
}

// ── Drawing ──────────────────────────────────────────────────

function ground(ctx: CanvasRenderingContext2D, w: number, h: number, floor: number): void {
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#1a1128';
  ctx.fillRect(0, 0, w, h);
  // A few far lights, so the stage is not an empty box.
  ctx.fillStyle = '#2c1e45';
  for (let i = 0; i < 9; i++) ctx.fillRect((i * 53 + 17) % w, 14 + ((i * 37) % (floor - 50)), 2, 2);
  ctx.fillStyle = '#4a3340';
  ctx.fillRect(0, floor, w, h - floor);
  ctx.fillStyle = '#d9621f';
  ctx.fillRect(0, floor, w, 3);
}

/** One frame of a strip, with the fighter's feet at (x, y). */
function drawStrip(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  meta: ClipMeta,
  frame: number,
  x: number,
  y: number,
  scale: number,
): void {
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, frame * meta.w, 0, meta.w, meta.h, x - meta.ax * scale, y - meta.ay * scale, meta.w * scale, meta.h * scale);
}

function metaOf(key: ClipKey): ClipMeta | null {
  return strips.get(key)?.meta ?? null;
}

function frameOf(meta: ClipMeta): number {
  // A loop plays at its own speed. An action plays, then holds its last frame for a moment.
  const fps = meta.fps ?? 10;
  const at = Math.floor((tick * fps) / 60);
  if (meta.loop) return at % meta.n;
  return Math.min(meta.n - 1, at % (meta.n + 6));
}

/** A fighter from the roster standing still, for the cards. */
function drawRosterFighter(ctx: CanvasRenderingContext2D, key: number, c: CharacterDef, x: number, y: number, size: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size, size);
  const pose = idlePose(c, tick);
  if (!drawClipFighter(ctx, key, c, null, pose, 0, 0, 1, false, tick)) drawFighterArt(ctx, c, pose, 0, 0, 1, false);
  ctx.restore();
}

/** The big picture of the wait and done screens. */
function drawHero(): void {
  const canvas = $('#mk-hero') as HTMLCanvasElement | null;
  if (!canvas) return;
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  const floor = h - 34;
  ground(ctx, w, h, floor);

  // The ready screen: the player tries the fighter, until a click on a move shows that move.
  // The arena has other controls, so its ready screen only shows the fighter.
  if (screen === 'done' && character && !heroPicked && !arena) {
    if (!practice) practice = createPractice(character, character);
    practice.update(performance.now());
    practice.draw(ctx, w, floor);
    return;
  }
  const shout = arena && screen === 'done' && character ? character.shout : '';

  const strip = heroClip ? strips.get(heroClip) : undefined;
  const meta = heroClip ? metaOf(heroClip) : null;
  if (strip && meta && strip.img.complete && job) {
    drawStrip(ctx, strip.img, meta, frameOf(meta), w / 2, floor, 2 / job.px);
    if (shout) drawShout(ctx, w / 2 + 44, 14, shout);
    return;
  }
  if (character && job?.picture) {
    // It has a body, but no move is filmed yet: the paper puppet stands and breathes.
    ctx.save();
    ctx.translate(w / 2, floor);
    ctx.scale(2, 2);
    drawFighterArt(ctx, character, idlePose(character, tick), 0, 0, 1, false);
    ctx.restore();
    if (shout) drawShout(ctx, w / 2 + 44, 14, shout);
    return;
  }
  if (photoImage) {
    // Only the photo so far: show it, with a line that reads it from top to bottom.
    const ph = floor - 26;
    const pw = Math.min(w - 40, (photoImage.naturalWidth / photoImage.naturalHeight) * ph);
    const px = (w - pw) / 2;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(photoImage, px, 14, pw, ph);
    ctx.strokeStyle = '#ffd43b';
    ctx.lineWidth = 3;
    ctx.strokeRect(px - 1.5, 12.5, pw + 3, ph + 3);
    const scan = 14 + ((tick * 1.2) % ph);
    ctx.fillStyle = 'rgba(255, 212, 59, 0.85)';
    ctx.fillRect(px, scan, pw, 2);
  }
}

/** A speech bubble with the shout word, its top middle at (x, y). */
function drawShout(ctx: CanvasRenderingContext2D, x: number, y: number, word: string): void {
  ctx.font = 'bold 16px "Courier New", monospace';
  const bw = Math.ceil(ctx.measureText(word).width) + 18;
  const bh = 26;
  const left = Math.round(Math.min(ctx.canvas.width - bw - 4, Math.max(4, x - bw / 2)));
  ctx.fillStyle = '#1b1020';
  ctx.fillRect(left - 2, y - 2, bw + 4, bh + 4);
  ctx.fillRect(left + 10, y + bh, 10, 8);
  ctx.fillStyle = '#fff8e7';
  ctx.fillRect(left, y, bw, bh);
  ctx.fillRect(left + 12, y + bh, 6, 5);
  ctx.fillStyle = '#1a1423';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(word, left + bw / 2, y + bh / 2 + 1);
}

function drawTiles(): void {
  if (!job) return;
  for (const clip of job.clips) {
    const strip = strips.get(clip.key);
    if (!strip || !strip.img.complete) continue;
    const meta = strip.meta;
    const canvas = $(`#mk-tile-${clip.key}`) as HTMLCanvasElement | null;
    if (!canvas) continue;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#1a1128';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min((canvas.width - 6) / meta.w, (canvas.height - 6) / meta.h);
    const x = (canvas.width - meta.w * scale) / 2 + meta.ax * scale;
    drawStrip(ctx, strip.img, meta, frameOf(meta), x, canvas.height - 3 - (meta.h - meta.ay) * scale, scale);
  }
}

function drawStart(): void {
  const photoCard = $('#mk-card-photo') as HTMLCanvasElement | null;
  if (photoCard) {
    const ctx = photoCard.getContext('2d')!;
    const w = photoCard.width;
    const h = photoCard.height;
    ground(ctx, w, h, h - 26);
    // A photo on the left: a plain frame with a simple person in it.
    const fx = 44;
    const fy = 24;
    ctx.fillStyle = '#f1e9ff';
    ctx.fillRect(fx - 5, fy - 5, 82, 108);
    ctx.fillStyle = '#6fa8dc';
    ctx.fillRect(fx, fy, 72, 86);
    ctx.fillStyle = '#e8b796';
    ctx.fillRect(fx + 26, fy + 14, 20, 20);
    ctx.fillStyle = '#5a3a22';
    ctx.fillRect(fx + 24, fy + 10, 24, 8);
    ctx.fillStyle = '#e3a81c';
    ctx.fillRect(fx + 16, fy + 36, 40, 50);
    // An arrow that walks from the photo to the fighter.
    ctx.fillStyle = '#ffd43b';
    const ax = 150 + ((tick >> 3) % 4) * 3;
    ctx.fillRect(ax, 72, 40, 10);
    for (let i = 0; i < 5; i++) ctx.fillRect(ax + 40 + i * 5, 59 + i * 4, 5, 36 - i * 8);
    // Fighters that were made this way.
    const made = roster.filter((c) => ['Itay', 'Scrapper', 'Vendo'].includes(c.name));
    made.slice(0, 2).forEach((c, i) => drawRosterFighter(ctx, 900 + i, c, 262 + i * 78, h - 26, 1.6));
  }
  const handCard = $('#mk-card-hand') as HTMLCanvasElement | null;
  if (handCard) {
    const ctx = handCard.getContext('2d')!;
    ground(ctx, handCard.width, handCard.height, handCard.height - 26);
    const kit = roster.find((c) => c.name === 'Springo') ?? roster[0];
    if (kit) drawRosterFighter(ctx, 910, kit, 70, handCard.height - 26, 1.6);
    // Sliders, to say "you set the numbers".
    for (let i = 0; i < 4; i++) {
      const y = 34 + i * 22;
      ctx.fillStyle = '#3a2752';
      ctx.fillRect(130, y, 110, 6);
      ctx.fillStyle = '#ffd43b';
      ctx.fillRect(130 + [70, 30, 90, 50][i], y - 5, 8, 16);
    }
  }
  root?.querySelectorAll<HTMLCanvasElement>('canvas[data-mine]').forEach((canvas, i) => {
    const c = roster.find((r) => r.name === canvas.dataset.mine);
    const ctx = canvas.getContext('2d')!;
    ground(ctx, canvas.width, canvas.height, canvas.height - 14);
    if (c) drawRosterFighter(ctx, 920 + i, c, canvas.width / 2, canvas.height - 14, 1.3);
  });
}

// ── Screens ──────────────────────────────────────────────────

function header(title: string, sub = ''): string {
  return `<div class="top"><h1>${esc(title)}</h1>
      <button class="quiet" data-do="close">CLOSE (ESC)</button></div>
    ${sub ? `<p class="sub">${sub}</p>` : ''}`;
}

/** Why no fighter can be made from a photo now, or an empty text when one can. */
function offLine(): string {
  if (!forgeServer) return NO_SERVER;
  if (infoAsked && !info) return 'The forge server does not answer now. Try again in a moment.';
  // An older forge server would film every move for a fighter that asks for none, at the full price.
  if (arena && info && !info.puppet) return 'This forge server cannot make an arena fighter yet. It needs an update.';
  return '';
}

function costLine(): string {
  const off = offLine();
  if (off) return `<span class="warn">${esc(off)}</span>`;
  if (!info) return '';
  if (info.test) return '<span class="warn">TEST MODE: no model runs and nothing is paid. Every photo gives the same test fighter.</span>';
  if (arena && info.puppet) {
    return `Uses about <b>${info.puppet.credits} PipeFX credits</b> and takes about <b>${info.puppet.minutes} minutes</b>.`;
  }
  return `Uses about <b>${info.credits} PipeFX credits</b> and takes about <b>${info.minutes} minutes</b>.`;
}

function buildStart(): string {
  const saved = loadSaved();
  const later = forgeServer ? laterJobs() : {};
  const mine = saved
    .map(
      (c) => `<div class="f"><canvas data-mine="${esc(c.name)}" width="150" height="110"></canvas>
        <div class="n">${esc(c.name)}</div>
        ${later[String(c.name)] ? `<button class="quiet" data-later="${esc(c.name)}">FILM MOVES</button>` : ''}
        <button class="quiet" data-edit="${esc(c.name)}">CHANGE</button><button class="quiet" data-delete="${esc(c.name)}">DELETE</button></div>`,
    )
    .join('');
  const off = offLine();
  return `${header('MAKE A FIGHTER')}
    <div class="cards">
      <button class="card main" data-do="photo">
        <canvas id="mk-card-photo" width="440" height="150"></canvas>
        <div class="text"><span class="tag">START HERE</span>
          <div class="title">FROM A PHOTO</div>
          <div class="line">Send one photo of you. Get a fighter that looks like you, with its own attacks and animations.</div>
          ${off ? `<div class="line warn">${off}</div>` : ''}</div>
      </button>
      <button class="card" data-do="hand">
        <canvas id="mk-card-hand" width="290" height="150"></canvas>
        <div class="text">
          <div class="title">BY HAND</div>
          <div class="line">Set the look, the stats and every attack number yourself.</div></div>
      </button>
    </div>
    ${saved.length > 0 ? `<h2>YOUR FIGHTERS</h2><div class="mine">${mine}</div>` : ''}
    ${startNote ? `<div class="bad">${esc(startNote)}</div>` : ''}`;
}

function buildPhoto(): string {
  const nameOk = fighterName.trim() !== '';
  const hints = arena
    ? `<li>The whole body is best. The face and the clothes must be clear.</li>
            <li>In the arena every body is the same: your fighter brings its look and a shout.</li>
            <li>The game does not keep the photo.</li>`
    : `<li>The whole body is best. The face and the clothes must be clear.</li>
            <li>Things in the photo become attacks: a guitar, a dog, a coffee cup.</li>
            <li>The game does not keep the photo.</li>`;
  return `${header(arena ? 'YOUR ARENA FIGHTER' : 'A FIGHTER FROM A PHOTO')}
    <div class="two">
      <div class="drop${photo ? ' has' : ''}" id="mk-drop">
        ${
          photo
            ? `<img src="${photo}" alt="Your photo"><button class="change" data-do="pick">CHANGE THE PHOTO</button>`
            : `<canvas id="mk-card-photo" width="440" height="150" style="width:78%"></canvas>
               <div class="big">PUT YOUR PHOTO HERE</div>
               <div class="note">Click to pick a file, or drop a photo on this box.</div>`
        }
      </div>
      <div>
        <div class="num${nameOk ? ' ok' : ''}" id="mk-n1"><div class="n">1</div><div class="b"><div class="t">The name of your fighter</div>
          <input type="text" id="mk-name" maxlength="24" placeholder="Type a name" value="${esc(fighterName)}"></div></div>
        <div class="num${photo ? ' ok' : ''}"><div class="n">2</div><div class="b"><div class="t">One photo of one person</div>
          <ul>${hints}</ul></div></div>
        <div class="num"><div class="n">3</div><div class="b"><div class="t">Press the button and wait</div>
          <div class="note" style="margin-top:6px">${costLine()}</div>
          <div style="margin-top:14px"><button class="go" id="mk-go" data-do="go"${nameOk && photo && !offLine() ? '' : ' disabled'}>MAKE MY FIGHTER</button></div>
          <div class="bad" id="mk-problem">${esc(problem)}</div></div></div>
      </div>
    </div>
    <input type="file" id="mk-file" accept="image/jpeg,image/png,image/webp" style="display:none">
    ${arena ? '' : '<div class="actions"><button class="quiet" data-do="start">&lt; BACK</button></div>'}`;
}

function tileHtml(key: ClipKey, label: string): string {
  return `<button class="tile" id="mk-t-${key}" data-clip="${key}">
      <canvas id="mk-tile-${key}" width="104" height="78"></canvas>
      <div class="l">${esc(label)}</div><div class="m" id="mk-m-${key}"></div></button>`;
}

function tips(): string[] {
  return arena ? ARENA_TIPS : TIPS;
}

function buildWait(): string {
  const steps = (job?.steps ?? [])
    .filter((s) => !noFilm || PUPPET_STEPS.includes(s.key))
    .map((s) => `<li id="mk-s-${s.key}"><span class="dot"></span><span>${esc(s.label)}</span><span class="count" id="mk-c-${s.key}"></span></li>`)
    .join('');
  const back = arena ? 'If the page closes, come back here: your fighter waits for you.' : 'If the page closes, open MAKE A FIGHTER again: your fighter waits for you.';
  return `${header(`MAKING ${fighterName.toUpperCase()}`)}
    <div class="bar"><div id="mk-bar"></div></div>
    <div class="barline"><span><b id="mk-pct">0%</b> <span id="mk-now"></span></span><span id="mk-left"></span></div>
    <div class="two" style="margin-top:20px">
      <div>
        <div class="hero"><canvas id="mk-hero" width="320" height="230"></canvas><div class="herocap" id="mk-cap"></div></div>
        ${arena ? '' : '<div class="story" id="mk-story"></div>'}
        <div class="tip"><b>TIP</b> <span id="mk-tip">${esc(tips()[0])}</span></div>
      </div>
      <div>
        <ul class="steps">${steps}</ul>
        ${noFilm ? '' : `<div class="tiles">${CLIPS.map((c) => tileHtml(c.key, c.label)).join('')}</div>`}
        <div class="note" style="margin-top:14px">Keep this page open. ${job?.test ? '<span class="warn">TEST MODE: this is a test fighter, and nothing is paid.</span>' : back}</div>
      </div>
    </div>`;
}

function buildDone(): string {
  const stats = (job?.character?.stats ?? {}) as Record<string, number>;
  const bars = STAT_NAMES.map(
    (s) => `<span class="k">${s === 'size' ? 'SMALL' : s.toUpperCase()}</span>
      <span class="track"><div style="width:${Math.round(((stats[s] ?? 0) / STAT_MAX[s]) * 100)}%"></div></span><span>${stats[s] ?? 0}</span>`,
  ).join('');
  return `${header(`${fighterName.toUpperCase()} IS READY`)}
    <div class="two">
      <div>
        <div class="hero"><canvas id="mk-hero" width="320" height="230"></canvas><div class="herocap" id="mk-cap"></div></div>
        <div class="keys"><b>TRY YOUR FIGHTER</b>
          <span><kbd>A</kbd><kbd>D</kbd> move</span> <span><kbd>W</kbd> jump</span> <span><kbd>F</kbd> attack</span>
          <span><kbd>G</kbd> special</span> <span><kbd>H</kbd> shield</span> <span><kbd>F</kbd>+<kbd>G</kbd> super</span>
          <div class="more">Hold a direction with attack for the other attacks. Shield with a direction rolls, and shield with attack grabs. The arrow keys with K, L and ; work too. Click a move below to look at it.</div>
        </div>
        ${job?.note ? `<div class="note warn" style="margin-top:12px">${esc(job.note)}</div>` : ''}
        ${
          job?.again && job.state === 'done'
            ? `<div class="actions"><button class="go" data-do="film">FILM ${job.again.clips === 1 ? 'THE MISSING MOVE' : `THE ${job.again.clips} MISSING MOVES`}</button>
               <span class="note">About ${job.again.credits} PipeFX credits. Or click one missing move below to film only that move (about ${Math.round(job.again.credits / job.again.clips)} credits).</span></div>`
            : ''
        }
        <div class="actions">
          <button class="${job?.again ? '' : 'go'}" data-do="play">PLAY NOW</button>
          <button data-do="tune">CHANGE THE STATS</button>
          <button class="quiet" data-do="again">MAKE ANOTHER</button>
        </div>
        <div class="bad" id="mk-problem">${esc(problem)}</div>
      </div>
      <div>
        <div class="story" id="mk-story"></div>
        <div><span class="fair">FAIR</span> <span class="note">100 points, like every fighter.</span></div>
        <div class="stats">${bars}</div>
        <h2>THE MOVES <span class="note">(click one to see it${job?.again && job.state === 'done' ? '; click a missing one to film it' : ''})</span></h2>
        <div class="tiles">${CLIPS.map((c) => tileHtml(c.key, c.label)).join('')}</div>
      </div>
    </div>`;
}

/** The ready screen of an arena fighter: the fighter, its shout and PLAY. No stats: in the arena all bodies are the same. */
function buildArenaDone(): string {
  const again = job?.again && job.state === 'done' ? job.again : null;
  return `${header(`${fighterName.toUpperCase()} IS READY`)}
    <div class="two">
      <div>
        <div class="hero"><canvas id="mk-hero" width="320" height="230"></canvas><div class="herocap" id="mk-cap"></div></div>
      </div>
      <div>
        <p class="sub" style="font-size:18px;color:#fff">In the arena every body is the same. Your fighter brings its look and its shout.</p>
        <p class="note">PLAY saves the fighter with your other fighters, so the brawl can use it too.
          ${again ? `Its moves for the brawl are not filmed yet. To film them later, press C in the brawl and pick FILM MOVES (about ${again.credits} PipeFX credits).` : ''}</p>
        ${job?.note ? `<div class="note warn" style="margin-top:12px">${esc(job.note)}</div>` : ''}
        <div class="actions">
          <button class="go" data-do="play">PLAY</button>
          <button class="quiet" data-do="again">MAKE ANOTHER</button>
        </div>
        <div class="bad" id="mk-problem">${esc(problem)}</div>
      </div>
    </div>`;
}

function buildFailed(): string {
  return `${header('THAT DID NOT WORK')}
    <p class="sub" style="font-size:18px;color:#fff">${esc(problem || 'The fighter could not be made.')}</p>
    <div class="actions"><button class="go" data-do="photo">TRY AGAIN</button>${arena ? '' : '<button class="quiet" data-do="start">&lt; BACK</button>'}</div>`;
}

function show(next: Screen): void {
  if (!root) return;
  screen = next;
  if (next !== 'start') startNote = '';
  root.innerHTML = `<div class="page">${
    next === 'start'
      ? buildStart()
      : next === 'photo'
        ? buildPhoto()
        : next === 'wait'
          ? buildWait()
          : next === 'done'
            ? arena
              ? buildArenaDone()
              : buildDone()
            : buildFailed()
  }</div>`;
  root.scrollTop = 0;
  if (next === 'photo') ($('#mk-name') as HTMLInputElement | null)?.focus();
  if (next === 'wait' || next === 'done') updateJob();
}

// ── The job ──────────────────────────────────────────────────

function percent(view: JobView): number {
  let done = 0;
  // A job with no clips has only the first steps: they make the whole bar.
  const steps = noFilm ? view.steps.filter((s) => PUPPET_STEPS.includes(s.key)) : view.steps;
  const total = steps.reduce((sum, s) => sum + (WEIGHT[s.key] ?? 0), 0) || 100;
  for (const step of steps) {
    const weight = ((WEIGHT[step.key] ?? 0) * 100) / total;
    if (step.state === 'done') done += weight;
    else if (step.key === 'film') {
      const ready = view.clips.filter((c) => c.state === 'done' || c.state === 'skip').length + view.clips.filter((c) => c.state === 'work').length * 0.4;
      done += (weight * ready) / view.clips.length;
    } else if (step.state === 'work') done += weight * 0.4;
  }
  return Math.min(100, Math.round(done));
}

function timeLeft(pct: number): string {
  const elapsed = (Date.now() - startedAt) / 1000;
  if (pct >= 100) return '';
  // The first guess comes from the server. After a while the real speed is the better guide.
  const guess = ((noFilm ? info?.puppet?.minutes : info?.minutes) ?? 0) * 60;
  const seconds = pct >= 12 && elapsed > 8 ? (elapsed * (100 - pct)) / pct : guess > 0 ? guess * (1 - pct / 100) : -1;
  if (seconds < 0) return '';
  if (seconds < 50) return 'less than a minute left';
  return `about ${Math.max(1, Math.round(seconds / 60))} min left`;
}

/** Give the fighter of this job the moves that are here, so the practice stage shows them. */
function applyPack(): void {
  if (!character || !job) return;
  const clips: Record<string, ClipMeta> = {};
  const urls: Record<string, string> = {};
  for (const [key, strip] of strips) {
    clips[key] = strip.meta;
    urls[key] = strip.url;
  }
  setClipPack(character, { px: job.px, clips }, urls);
}

/** Get the strip of every clip that is done and not here yet. */
function fetchNewStrips(): void {
  if (!job || !jobId) return;
  const id = jobId;
  for (const clip of job.clips) {
    if (clip.state === 'skip' && strips.has(clip.key)) {
      // The action was left out after all: forget its strip.
      URL.revokeObjectURL(strips.get(clip.key)!.url);
      strips.delete(clip.key);
      asked.delete(clip.key);
      applyPack();
      if (heroClip === clip.key) heroClip = strips.has('idle') ? 'idle' : null;
    }
    const meta = clip.meta;
    const take = clip.take;
    if (clip.state !== 'done' || !meta || asked.get(clip.key) === take) continue;
    asked.set(clip.key, take);
    fetchStrip(id, clip.key).then(
      (blob) => {
        if (jobId !== id) return;
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          // The big picture shows the newest move, until the player picks one.
          if (!heroPicked) heroClip = clip.key;
          // The line under the big picture must name the move that plays.
          updateJob();
          maybeFinish();
        };
        img.src = url;
        const before = strips.get(clip.key);
        if (before) URL.revokeObjectURL(before.url);
        strips.set(clip.key, { blob, img, url, meta, take });
        applyPack();
      },
      () => {
        if (asked.get(clip.key) === take) asked.delete(clip.key);
      },
    );
  }
}

/** Bring the page in line with the job. */
function updateJob(): void {
  if (!job || !root) return;
  const view = job;
  if (!character && view.character) {
    try {
      character = loadCharacter(view.character);
    } catch {
      character = null;
    }
  }
  if (character && view.picture) setPartsSheet(character, view.picture);

  const pct = percent(view);
  const bar = $('#mk-bar');
  if (bar) bar.style.width = `${pct}%`;
  const working = view.steps.find((s) => s.state === 'work');
  const set = (selector: string, text: string): void => {
    const el = $(selector);
    if (el && el.textContent !== text) el.textContent = text;
  };
  set('#mk-pct', `${pct}%`);
  set('#mk-now', working ? working.label : '');
  set('#mk-left', timeLeft(pct));
  for (const step of view.steps) {
    const li = $(`#mk-s-${step.key}`);
    if (!li) continue;
    li.className = step.state === 'wait' ? '' : step.state;
    const dot = li.querySelector('.dot');
    if (dot) dot.textContent = step.state === 'done' ? '✓' : '';
    if (step.key === 'film') {
      const ready = view.clips.filter((c) => c.state === 'done').length;
      const wanted = view.clips.filter((c) => c.state !== 'skip').length;
      set('#mk-c-film', step.state === 'wait' ? '' : `${ready} of ${wanted}`);
    }
  }
  for (const clip of view.clips) {
    const tile = $(`#mk-t-${clip.key}`);
    // A missing move on the ready screen: one click films it.
    const can = clip.state === 'skip' && canFilm();
    if (tile) tile.className = `tile${clip.state === 'wait' ? '' : ` ${clip.state}`}${can ? ' can' : ''}${heroClip === clip.key && clip.state === 'done' ? ' on' : ''}`;
    const attack = CLIPS.find((c) => c.key === clip.key);
    const name = attack && 'attack' in attack ? view.story?.moveNames[attack.attack] : clip.key === 'super' ? superName(view) : '';
    set(`#mk-m-${clip.key}`, clip.state === 'skip' ? (can ? 'click to film' : 'not filmed') : clip.state === 'work' && screen === 'done' ? 'filming...' : (name ?? ''));
  }
  const story = $('#mk-story');
  if (story && view.story && story.dataset.set !== '1') {
    story.dataset.set = '1';
    story.innerHTML = `<div class="idea">${esc(view.story.idea)}</div>
      <div class="sw"><b>STRONG AT</b> ${esc(view.story.strongAt)}<br><b class="w">WEAK AT</b> ${esc(view.story.weakAt)}</div>`;
  }
  const label = CLIPS.find((c) => c.key === heroClip)?.label;
  const moveName = $(`#mk-m-${heroClip ?? ''}`)?.textContent;
  set(
    '#mk-cap',
    screen === 'done' && arena && character
      ? `${fighterName} shouts ${character.shout} in the arena.`
      : screen === 'done' && character && !heroPicked
      ? `You control ${fighterName}. Use the keys below.`
      : heroClip && strips.has(heroClip)
        ? `${label}${moveName ? `: ${moveName}` : ''}${screen === 'done' ? '   (press a game key to play again)' : ''}`
        : view.picture
        ? view.state === 'working'
          ? noFilm
            ? 'Your body is drawn. Now it stands up...'
            : 'Your body is ready. The camera rolls...'
          : 'The puppet look. No move is filmed yet.'
        : photoImage
          ? 'Reading your photo...'
          : '',
  );
  fetchNewStrips();
}

function superName(view: JobView): string {
  const name = (view.character?.super as Raw | undefined)?.name;
  return typeof name === 'string' ? name : '';
}

/** The job is done and every strip is here: show the fighter. */
function maybeFinish(): void {
  if (screen !== 'wait' || !job || job.state !== 'done') return;
  if (job.clips.some((c) => c.state === 'done' && !(strips.get(c.key)?.take === c.take && strips.get(c.key)?.img.complete))) return;
  window.clearTimeout(pollTimer);
  // The job stays remembered until the fighter is saved: a reload of the
  // page must not lose a fighter that was paid for.
  heroClip = strips.has('idle') ? 'idle' : heroClip;
  heroPicked = false;
  show('done');
}

function fail(text: string): void {
  window.clearTimeout(pollTimer);
  localStorage.removeItem(JOB_KEY);
  problem = text;
  show('failed');
}

async function poll(): Promise<void> {
  // The ready screen asks too, while a move that the player clicked is filmed.
  if (!jobId || !(screen === 'wait' || (screen === 'done' && job?.state === 'working'))) return;
  const id = jobId;
  try {
    const view = await readFighter(id);
    if (jobId !== id) return;
    job = view;
  } catch (e) {
    // One missed answer is not a failure: the server may be busy. Ask again.
    if (jobId !== id) return;
    const gone = e instanceof PhotoError && e.message === 'no such fighter';
    if (gone) return fail('The forge server lost this fighter. Start again.');
  }
  if (!job) return;
  if (job.state === 'failed') return fail(job.error ?? 'The fighter could not be made. Try again.');
  updateJob();
  maybeFinish();
  if (screen === 'done' && job.state !== 'working') {
    // The move that the player clicked is here, or it failed: show the buttons and the note again.
    if (job.clips.some((c) => c.state === 'done' && strips.get(c.key)?.take !== c.take)) {
      pollTimer = window.setTimeout(() => void poll(), 400);
      return;
    }
    return show('done');
  }
  if (screen === 'wait' || screen === 'done') pollTimer = window.setTimeout(() => void poll(), job.test ? 500 : 2500);
}

function resetJob(): void {
  window.clearTimeout(pollTimer);
  for (const strip of strips.values()) URL.revokeObjectURL(strip.url);
  strips.clear();
  asked.clear();
  jobId = null;
  job = null;
  character = null;
  practice = null;
  heroClip = null;
  heroPicked = false;
}

function watch(id: string, view: JobView, films?: boolean): void {
  jobId = id;
  job = view;
  fighterName = view.name;
  // A job that films no clips marks every clip 'skip' from its start.
  noFilm = films === undefined ? puppetOnly(view) : !films;
  startedAt = Date.now();
  show('wait');
  pollTimer = window.setTimeout(() => void poll(), 400);
}

async function go(): Promise<void> {
  const name = fighterName.trim();
  if (!photo || name === '' || offLine()) return;
  if (roster.some((c) => c.name.toLowerCase() === name.toLowerCase()) && !loadSaved().some((c) => c.name === name)) {
    problem = `The game already has a fighter named ${name}. Pick another name.`;
    return show('photo');
  }
  const button = $('#mk-go') as HTMLButtonElement | null;
  if (button) button.disabled = true;
  problem = '';
  resetJob();
  try {
    // The arena films no clip: only the look and the puppet parts are made.
    const films = !arena;
    const id = await startFighter(photo, name, name, films ? undefined : []);
    localStorage.setItem(JOB_KEY, id);
    watch(id, await readFighter(id), films);
  } catch (e) {
    problem = e instanceof PhotoError ? e.message : 'Something went wrong. Try again.';
    show('photo');
  }
}

/** True when the player can ask for missing moves now: on the ready screen, with a server that can film them. */
function canFilm(): boolean {
  return screen === 'done' && !!job?.again && job.state === 'done';
}

/**
 * Film moves that are missing one more time. With no list, all of them: the
 * wait screen shows again. With a list (a click on one move), the ready
 * screen stays and the move shows there when it is filmed.
 */
async function film(only?: ClipKey[]): Promise<void> {
  if (!jobId || !canFilm()) return;
  const id = jobId;
  const button = $('[data-do="film"]') as HTMLButtonElement | null;
  if (button) button.disabled = true;
  problem = '';
  try {
    await filmAgain(id, only);
    // The moves are paid for now: a reload of the page must find this job again.
    localStorage.setItem(JOB_KEY, id);
    noFilm = false;
    job = await readFighter(id);
    if (jobId !== id) return;
    if (only) {
      heroPicked = false;
      show('done');
    } else {
      startedAt = Date.now();
      heroPicked = false;
      show('wait');
    }
    window.clearTimeout(pollTimer);
    pollTimer = window.setTimeout(() => void poll(), 400);
  } catch (e) {
    problem = e instanceof PhotoError ? e.message : 'Something went wrong. Try again.';
    show('done');
  }
}

/** The finished fighter, ready to save: its file, its picture and its video frames. */
function finished(): { raw: Raw; picture: string | null; pack: ClipPack } | null {
  if (!job?.character) return null;
  const pack: ClipPack = { sheet: { px: job.px, clips: {} }, strips: {} };
  for (const clip of job.clips) {
    const strip = strips.get(clip.key);
    if (clip.state !== 'done' || !strip) continue;
    pack.sheet.clips[clip.key] = strip.meta;
    pack.strips[clip.key] = strip.blob;
  }
  return { raw: job.character, picture: job.picture, pack };
}

async function play(): Promise<void> {
  const made = finished();
  if (!made) return;
  const name = String(made.raw.name);
  try {
    saveCharacter(made.raw, made.picture);
    await savePack(name, made.pack);
  } catch (e) {
    const el = $('#mk-problem');
    if (el) el.textContent = e instanceof Error ? e.message : 'The fighter could not be saved.';
    return;
  }
  // Moves that are not filmed can be filmed later, from the list of saved fighters.
  rememberLater(name, job?.again && jobId ? jobId : null);
  localStorage.removeItem(JOB_KEY);
  resetJob();
  screen = 'start';
  onChange();
  const done = arena && onArenaDone ? onArenaDone : onPlay;
  closeMaker();
  done(name);
}

/** FILM MOVES on a saved fighter: open its job again, so its missing moves can be filmed. */
async function filmLater(name: string): Promise<void> {
  const id = laterJobs()[name];
  if (!id) return;
  startNote = '';
  try {
    const view = await readFighter(id);
    if (!isMakerOpen() || screen !== 'start') return;
    if (!view.again) {
      rememberLater(name, null);
      startNote = `${name} has no moves to film.`;
      return show('start');
    }
    resetJob();
    watch(id, view);
  } catch (e) {
    if (e instanceof PhotoError && e.message === 'no such fighter') {
      rememberLater(name, null);
      startNote = `The forge does not keep ${name} any more, so its moves cannot be filmed.`;
    } else startNote = e instanceof PhotoError ? e.message : 'Something went wrong. Try again.';
    if (isMakerOpen() && screen === 'start') show('start');
  }
}

async function pickPhoto(file: Blob): Promise<void> {
  try {
    photo = await shrinkPhoto(file);
    photoImage = new Image();
    photoImage.src = photo;
    problem = '';
  } catch (e) {
    problem = e instanceof PhotoError ? e.message : 'The game cannot read that file.';
  }
  show('photo');
}

// ── Wiring ───────────────────────────────────────────────────

export function isMakerOpen(): boolean {
  return !!root?.classList.contains('open');
}

/** True while a fighter is being made: closing the screen now would hide a paid job. */
export function isMakerBusy(): boolean {
  return isMakerOpen() && screen === 'wait';
}

export function closeMaker(): void {
  root?.classList.remove('open');
  window.clearTimeout(pollTimer);
}

/**
 * Open the screens.
 *
 * With no options, for the brawl: the start screen with both ways to make a
 * fighter. With `arena: true`: straight to the photo screen. The forge then
 * makes only the look and the puppet parts (no video), there are no stats
 * screens, and PLAY calls `onDone` with the name of the saved fighter.
 */
export function openMaker(options?: { arena?: boolean; onDone?: (name: string) => void }): void {
  if (!root) return;
  arena = options?.arena === true;
  onArenaDone = arena ? options?.onDone ?? null : null;
  root.classList.add('open');
  const first: Screen = arena ? 'photo' : 'start';
  // A fighter that is still being made comes first.
  const waiting = localStorage.getItem(JOB_KEY);
  if (jobId && job && (job.state === 'working' || screen === 'wait')) {
    show('wait');
    pollTimer = window.setTimeout(() => void poll(), 200);
  } else if (waiting && forgeServer) {
    show(first);
    readFighter(waiting).then(
      (view) => {
        if (!isMakerOpen() || screen !== first) return;
        resetJob();
        watch(waiting, view);
      },
      (e: unknown) => {
        // Forget the fighter only when the server says that it is gone. A server
        // that does not answer for a moment must not lose a fighter that was paid for.
        if (e instanceof PhotoError && e.message === 'no such fighter') localStorage.removeItem(JOB_KEY);
      },
    );
  } else {
    show(screen === 'done' && job ? 'done' : first);
  }
  void forgeInfo().then((answer) => {
    info = answer;
    infoAsked = true;
    if (isMakerOpen() && (screen === 'start' || screen === 'photo')) show(screen);
  });
}

/**
 * Set the screens up.
 * @param changed called when the saved characters change
 * @param playNow called with the name of a new fighter when the player wants to fight with it
 */
export function initMaker(changed: () => void, playNow: (name: string) => void): void {
  onChange = changed;
  onPlay = playNow;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  root = document.createElement('div');
  root.id = 'maker';
  document.body.appendChild(root);

  root.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-do],[data-clip],[data-edit],[data-delete],[data-later],#mk-drop');
    if (!el) return;
    const action = el.dataset.do;
    if (action === 'close') {
      const again = arena ? 'Your fighter waits for you here.' : 'You can open it again with C.';
      if (screen === 'wait' && !window.confirm(`Your fighter is still being made. Close this screen? ${again}`)) return;
      closeMaker();
    } else if (action === 'start') show('start');
    else if (action === 'photo') {
      problem = '';
      show('photo');
    } else if (action === 'hand') openCreator();
    else if (action === 'pick' || el.id === 'mk-drop') ($('#mk-file') as HTMLInputElement | null)?.click();
    else if (action === 'go') void go();
    else if (action === 'play') void play();
    else if (action === 'film') void film();
    else if (action === 'again') {
      if (!window.confirm('This fighter is not saved yet. Leave it and make another?')) return;
      localStorage.removeItem(JOB_KEY);
      resetJob();
      photo = null;
      photoImage = null;
      fighterName = '';
      show('photo');
    } else if (action === 'tune') {
      const made = finished();
      if (made) openCreatorWith(made.raw, made.picture, made.pack, job?.story?.moveNames ?? {});
    } else if (el.dataset.clip) {
      const key = el.dataset.clip as ClipKey;
      if (job?.clips.find((c) => c.key === key)?.state === 'skip') {
        if (canFilm()) void film([key]);
      } else if (strips.has(key)) {
        heroClip = key;
        heroPicked = true;
        tick = 0;
        updateJob();
      }
    } else if (el.dataset.later) {
      void filmLater(el.dataset.later);
    } else if (el.dataset.edit) {
      const name = el.dataset.edit;
      const found = loadSaved().find((c) => c.name === name);
      if (found) openCreatorWith(found, savedPicture(name), packOf(name), {});
    } else if (el.dataset.delete) {
      const name = el.dataset.delete;
      if (!window.confirm(`Delete ${name} from this browser?`)) return;
      deleteSaved(name);
      rememberLater(name, null);
      void savePack(name, null);
      onChange();
      show('start');
    }
  });

  root.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id !== 'mk-name') return;
    fighterName = el.value;
    const ok = fighterName.trim() !== '';
    $('#mk-n1')?.classList.toggle('ok', ok);
    const button = $('#mk-go') as HTMLButtonElement | null;
    if (button) button.disabled = !(ok && photo && !offLine());
  });

  root.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id !== 'mk-file') return;
    const file = el.files?.[0];
    el.value = '';
    if (file) void pickPhoto(file);
  });

  // A photo can be dropped on the box.
  root.addEventListener('dragover', (e) => {
    if (screen !== 'photo') return;
    e.preventDefault();
    $('#mk-drop')?.classList.add('over');
  });
  root.addEventListener('dragleave', () => $('#mk-drop')?.classList.remove('over'));
  root.addEventListener('drop', (e) => {
    if (screen !== 'photo') return;
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) void pickPhoto(file);
  });

  // The keys of the game move the fighter on the practice stage of the ready screen.
  const trying = (): boolean => isMakerOpen() && screen === 'done' && !arena && !!practice && !isCreatorOpen();
  window.addEventListener('keydown', (e) => {
    if (!trying() || isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || !isPracticeKey(e.code)) return;
    // The arrow keys must not scroll the page, and a click on a move must give the stage back.
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    practice!.key(e.code, true);
    if (heroPicked) {
      heroPicked = false;
      updateJob();
    }
  });
  window.addEventListener('keyup', (e) => practice?.key(e.code, false));
  window.addEventListener('blur', () => practice?.release());

  let tipAt = 1;
  const animate = (): void => {
    tick++;
    if (isMakerOpen()) {
      if (screen === 'start' || (screen === 'photo' && !photo)) drawStart();
      if (screen === 'wait' || screen === 'done') {
        drawHero();
        drawTiles();
      }
      if (screen === 'wait' && tick % 480 === 0) {
        const el = $('#mk-tip');
        const list = tips();
        if (el) el.textContent = list[tipAt++ % list.length];
      }
    }
    requestAnimationFrame(animate);
  };
  requestAnimationFrame(animate);
}
