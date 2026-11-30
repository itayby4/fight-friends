// The character creator: a form over the game where a player builds a
// fighter, sees it move, and sees at once whether it is fair. Characters can
// be saved in this browser, downloaded as a file, or loaded from a file.
// A fighter that the game made from a photo (see maker.ts) can be opened
// here too: the form then holds that fighter, with its own picture and
// video frames, and the player can change its numbers.

import { formatCost } from '../balance/cost';
import { formatReport, validateCharacter, type CharacterReport } from '../balance/validate';
import {
  BORROWS,
  BUDGET,
  EXTRA_MOVE_NAMES,
  FORMAT,
  getMove,
  LOOK_OPTIONS,
  moveLength,
  STAT_MAX,
  STAT_NAMES,
  toRaw,
  type CharacterDef,
  type ExtraMoveName,
} from '../sim/character';
import { fromPx, toPx } from '../sim/fixed';
import { activeHitbox, createState, hurtbox, projectileBox } from '../sim/sim';
import { Action, MoveSlot, type Rect } from '../sim/types';
import templateJson from '../../characters/template.json';
import { packOf, savePack, type ClipPack } from './packs';
import { drawFighterArt, setPartsSheet } from './puppet';
import { deleteSaved, loadSaved, roster, saveCharacter, savedPicture } from './roster';
import { poseOf } from './sprites';
import { junkyard } from './stages/junkyard';

type Raw = Record<string, unknown>;

const MOVES = ['neutral', 'side', 'up', 'air', 'down', 'dash', 'airUp', 'airDown', 'special'] as const;
type MoveKey = (typeof MOVES)[number];
const SLOT: Record<MoveKey, number> = {
  neutral: MoveSlot.Neutral,
  side: MoveSlot.Side,
  up: MoveSlot.Up,
  air: MoveSlot.Air,
  down: MoveSlot.Down,
  dash: MoveSlot.Dash,
  airUp: MoveSlot.AirUp,
  airDown: MoveSlot.AirDown,
  special: MoveSlot.Special,
};
const MOVE_HELP: Record<MoveKey, string> = {
  neutral: 'attack, no direction',
  side: 'attack + left or right',
  up: 'attack + up',
  air: 'attack in the air',
  down: 'attack + down',
  dash: 'attack while running',
  airUp: 'attack + up, in the air',
  airDown: 'attack + down, in the air',
  special: 'the special button',
};
const AIR_MOVES: readonly MoveKey[] = ['air', 'airUp', 'airDown'];
const STYLE_FIELD = `<option value="">(picked from the hitbox)</option>${['punch', 'uppercut', 'kick', 'swing', 'headbutt', 'spin', 'slam']
  .map((o) => `<option>${o}</option>`)
  .join('')}`;

function isExtra(move: MoveKey): move is ExtraMoveName {
  return (EXTRA_MOVE_NAMES as readonly string[]).includes(move);
}

/** Use the newer file format only when something needs it. */
function fixFormat(): void {
  const moves = (raw.moves ?? {}) as Raw;
  const superName = (raw.super as Raw | undefined)?.name;
  if (raw.super !== undefined && (typeof superName !== 'string' || superName.trim() === '')) delete raw.super;
  const needs = EXTRA_MOVE_NAMES.some((n) => moves[n] !== undefined) || raw.super !== undefined;
  raw.format = needs ? FORMAT : 1;
}

/** [field, lowest, highest, label] */
type Field = [string, number, number, string];
const HIT_FIELDS: Field[] = [
  ['damage', 1, 30, 'damage %'],
  ['knockback', 0, 80, 'knockback'],
  ['growth', 0, 150, 'growth'],
  ['angle.0', -100, 100, 'launch forward'],
  ['angle.1', -100, 100, 'launch up'],
];
const BOX_FIELDS: Field[] = [
  ['hitbox.x', -40, 36, 'box forward'],
  ['hitbox.y', -10, 80, 'box height'],
  ['hitbox.w', 4, 80, 'box width'],
  ['hitbox.h', 4, 80, 'box tall'],
];
const TIME_FIELDS: Field[] = [
  ['startup', 1, 40, 'startup ticks'],
  ['active', 1, 20, 'active ticks'],
  ['recovery', 1, 60, 'recovery ticks'],
];
const SPEED: Field = ['speed', 10, 90, 'speed'];
const SHOT_FIELDS: Field[] = [
  ['size', 4, 24, 'shot size'],
  ['life', 10, 120, 'shot life ticks'],
];

const CSS = `
#creator { position: fixed; inset: 0; z-index: 20; display: none; overflow: auto;
  background: rgba(18,12,28,0.96); color: #f1e9ff; font: 13px "Courier New", monospace; }
#creator.open { display: block; }
#creator .wrap { max-width: 1040px; margin: 0 auto; padding: 14px; display: flex; gap: 16px; flex-wrap: wrap; }
#creator .col { flex: 1 1 420px; min-width: 300px; }
#creator h1 { font-size: 22px; margin: 0 0 8px; color: #ffd43b; }
#creator h2 { font-size: 14px; margin: 14px 0 6px; color: #ff5d8f; }
#creator label { display: flex; align-items: center; gap: 6px; margin: 3px 0; }
#creator label span.name { width: 118px; color: #b9a7d6; }
#creator input[type=text], #creator input[type=number], #creator select {
  background: #2b1b3d; color: #fff; border: 2px solid #4a3163; padding: 3px 5px; font: inherit; }
#creator input[type=number] { width: 62px; }
#creator input[type=range] { flex: 1; }
#creator button { background: #ffd43b; color: #1a1423; border: 0; padding: 7px 10px; margin: 3px 3px 3px 0;
  font: bold 13px "Courier New", monospace; cursor: pointer; }
#creator button.plain { background: #4a3163; color: #fff; }
#creator button.on { background: #ff5d8f; color: #fff; }
#creator button:disabled { opacity: 0.4; cursor: default; }
#creator .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
#creator pre { background: #1a1423; padding: 10px; white-space: pre-wrap; margin: 6px 0; border: 2px solid #4a3163; }
#creator pre.fair { border-color: #51cf66; }
#creator pre.bad { border-color: #ff6b6b; }
#creator canvas { width: 100%; max-width: 480px; image-rendering: pixelated; background: #2b1b3d; border: 2px solid #4a3163; }
#creator .left { color: #ffd43b; }
#creator .over { color: #ff6b6b; }
#creator .hint { color: #b9a7d6; margin: 4px 0; }
`;

let root: HTMLDivElement | null = null;
let raw: Raw = structuredClone(templateJson) as Raw;
let report: CharacterReport = validateCharacter(raw);
let previewMove: MoveKey = 'neutral';
let previewTick = 0;
let checkTimer = 0;
let onChange: () => void = () => {};
/** The parts picture of the character in the form, as a data address, when it has one. */
let picture: string | null = null;
/** Its video frames, when it has some. */
let pack: ClipPack | null = null;
/** The funny names a model gave the attacks of a fighter from a photo. */
let moveNames: Record<string, string> = {};

function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, key) => (o as Raw | undefined)?.[key], obj);
}

function setPath(obj: Raw, path: string, value: unknown): void {
  const keys = path.split('.');
  let o: Raw = obj;
  for (const key of keys.slice(0, -1)) o = o[key] as Raw;
  o[keys[keys.length - 1]] = value;
}

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function numberField(path: string, [key, min, max, text]: Field): string {
  const full = `${path}.${key}`;
  return `<label><span class="name">${text}</span><input type="number" data-path="${full}" min="${min}" max="${max}" value="${esc(getPath(raw, full))}"></label>`;
}

/** The funny name the model gave an attack, for the heading of its section. */
function storyName(move: MoveKey): string {
  const name = moveNames[move];
  return name ? ` <span class="left">${esc(name)}</span>` : '';
}

function moveSection(move: MoveKey): string {
  const path = move === 'special' ? 'special' : `moves.${move}`;
  const special = raw.special as Raw;
  if (isExtra(move) && (raw.moves as Raw)[move] === undefined) {
    // Not made yet: it borrows a main attack, for free.
    return `<h2>${move.toUpperCase()}${storyName(move)} <span class="hint">(${MOVE_HELP[move]})</span>
        <button class="plain" data-preview="${move}">show</button></h2>
      <div class="hint">Same as ${BORROWS[move].toUpperCase()} for now, and free.
        <button class="plain" data-own="${move}">MAKE ITS OWN</button></div>`;
  }
  const own = isExtra(move)
    ? ` <button class="plain" data-borrow="${move}">USE ${BORROWS[move].toUpperCase()} AGAIN</button>`
    : '';
  const style = move === 'special'
    ? ''
    : `<label><span class="name">looks like</span><select data-path="${path}.style">${STYLE_FIELD.replace(
        `<option>${String((getPath(raw, path) as Raw | undefined)?.style ?? '')}</option>`,
        `<option selected>${String((getPath(raw, path) as Raw | undefined)?.style ?? '')}</option>`,
      )}</select></label>`;
  let fields = [...HIT_FIELDS, ...BOX_FIELDS, ...TIME_FIELDS];
  let extra = '';
  if (move === 'special') {
    const shot = special.template === 'projectile';
    fields = shot
      ? [...HIT_FIELDS, TIME_FIELDS[0], TIME_FIELDS[2], SPEED, ...SHOT_FIELDS]
      : [...fields, SPEED];
    extra = `<label><span class="name">kind</span><select data-path="special.template">
      <option value="dash"${special.template === 'dash' ? ' selected' : ''}>dash (rush forward)</option>
      <option value="leap"${special.template === 'leap' ? ' selected' : ''}>leap (shoot upward)</option>
      <option value="projectile"${shot ? ' selected' : ''}>projectile (throw something)</option>
    </select></label>`;
  }
  return `<h2>${move.toUpperCase()}${storyName(move)} <span class="hint">(${MOVE_HELP[move]})</span>
      <span data-cost="${move}"></span>
      <button class="plain" data-preview="${move}">show</button>${own}</h2>
    ${extra}${style}<div class="grid">${fields.map((f) => numberField(path, f)).join('')}</div>`;
}

function build(): void {
  if (!root) return;
  // Parts the file leaves out are picked from the name. Write them into the
  // file here, so the pickers show what is really drawn.
  const given = (raw.look ?? {}) as Raw;
  const drawn = validateCharacter({ ...raw, look: {} }).character?.look as Raw | undefined;
  const look: Raw = {};
  for (const part of Object.keys(LOOK_OPTIONS) as (keyof typeof LOOK_OPTIONS)[]) {
    const options: readonly string[] = LOOK_OPTIONS[part];
    const value = given[part];
    look[part] = typeof value === 'string' && options.includes(value) ? value : (drawn?.[part] ?? options[0]);
  }
  raw.look = look;
  const colors = raw.colors as Raw;
  const lookSelects = (Object.keys(LOOK_OPTIONS) as (keyof typeof LOOK_OPTIONS)[])
    .map(
      (part) => `<label><span class="name">${part === 'hairColor' ? 'hair colour' : part}</span><select data-path="look.${part}">
        ${LOOK_OPTIONS[part].map((o) => `<option${look[part] === o ? ' selected' : ''}>${o}</option>`).join('')}
      </select></label>`,
    )
    .join('');
  const statSliders = STAT_NAMES.map(
    (s) => `<label><span class="name">${s === 'size' ? 'size (smaller)' : s}</span>
      <input type="range" data-path="stats.${s}" min="0" max="${STAT_MAX[s]}" value="${esc(getPath(raw, `stats.${s}`))}">
      <span data-stat="${s}"></span></label>`,
  ).join('');
  const starts = roster.map((c, i) => `<option value="${i}">${esc(c.name)}</option>`).join('');
  const saved = loadSaved()
    .map((c) => `<option>${esc(c.name)}</option>`)
    .join('');

  root.innerHTML = `<div class="wrap">
    <div class="col">
      <h1>MAKE A CHARACTER</h1>
      <div class="hint">Every character gets the same budget. The report on the right says if yours is fair.</div>
      <label><span class="name">name</span><input type="text" data-path="name" maxlength="24" value="${esc(raw.name)}"></label>
      <label><span class="name">made by</span><input type="text" data-path="author" maxlength="40" value="${esc(raw.author)}"></label>
      <label><span class="name">start from</span><select id="cr-start"><option value="">(pick a fighter to copy)</option>${starts}</select>
        <button id="cr-random">SURPRISE ME</button></label>
      <label><span class="name">body colour</span><input type="color" data-path="colors.body" value="${esc(colors.body)}"></label>
      <label><span class="name">trim colour</span><input type="color" data-path="colors.trim" value="${esc(colors.trim)}"></label>
      <label><span class="name">super name</span><input type="text" data-path="super.name" maxlength="20" placeholder="(the usual name)" value="${esc((raw.super as Raw | undefined)?.name ?? '')}"></label>
      <h2>LOOK <span class="hint">(only the picture, never the fight)</span></h2>
      ${
        picture
          ? `<div class="hint">This fighter has its own picture${pack ? ' and animations' : ''}, so the parts below are not drawn.
               <button class="plain" id="cr-nopicture">REMOVE ${pack ? 'THEM' : 'THE PICTURE'}</button></div>`
          : ''
      }
      <div class="grid">${lookSelects}</div>
      <h2>STATS <span id="cr-points"></span></h2>
      ${statSliders}
      ${MOVES.map(moveSection).join('')}
    </div>
    <div class="col">
      <canvas id="cr-canvas" width="240" height="150"></canvas>
      <div class="hint">Green box: where it can be hit. Red box: where the attack hits.</div>
      <div>${MOVES.map((m) => `<button class="plain" data-preview="${m}">${m}</button>`).join('')}</div>
      <pre id="cr-report"></pre>
      <div>
        <button id="cr-save">SAVE AND PLAY</button>
        <button id="cr-download" class="plain">DOWNLOAD FILE</button>
        <button id="cr-load" class="plain">LOAD FILE</button>
        <button id="cr-close" class="plain">CLOSE (ESC)</button>
      </div>
      <label><span class="name">saved here</span><select id="cr-saved"><option value="">(none picked)</option>${saved}</select>
        <button id="cr-delete" class="plain">DELETE</button></label>
      <div class="hint" id="cr-message"></div>
      <input type="file" id="cr-file" accept=".json,application/json" style="display:none">
    </div>
  </div>`;
  refresh();
}

/** Update the numbers and the report without rebuilding the form. */
function refresh(): void {
  if (!root) return;
  fixFormat();
  report = validateCharacter(raw);
  // Every check makes a new character object, so it must learn its picture again.
  if (picture && report.character) setPartsSheet(report.character, picture);
  const stats = (raw.stats ?? {}) as Record<string, number>;
  let total = 0;
  for (const s of STAT_NAMES) {
    total += Number(stats[s]) || 0;
    const el = root.querySelector(`[data-stat="${s}"]`);
    if (el) el.textContent = String(stats[s]);
  }
  const points = root.querySelector('#cr-points')!;
  points.textContent = total > BUDGET ? `${total - BUDGET} points over!` : `${BUDGET - total} points left`;
  points.className = total > BUDGET ? 'over' : 'left';

  for (const m of MOVES) {
    const line = report.moveCosts.find((c) => c.move === m) ?? report.extraCosts.find((c) => c.move === m);
    const el = root.querySelector(`[data-cost="${m}"]`);
    if (el) el.textContent = line ? `cost ${formatCost(line.cost)}` : '';
  }
  const pre = root.querySelector('#cr-report') as HTMLElement;
  pre.textContent = formatReport(report);
  pre.className = report.ok ? 'fair' : 'bad';
  (root.querySelector('#cr-save') as HTMLButtonElement).disabled = !report.ok;
  root.querySelectorAll<HTMLElement>('[data-preview]').forEach((b) => {
    b.classList.toggle('on', b.dataset.preview === previewMove);
  });
}

function scheduleRefresh(): void {
  window.clearTimeout(checkTimer);
  checkTimer = window.setTimeout(refresh, 120);
}

function message(text: string): void {
  const el = root?.querySelector('#cr-message');
  if (el) el.textContent = text;
}

/** Switching the kind of special starts it from fair, ordinary numbers. */
function fixSpecial(): void {
  const kind = (raw.special as Raw).template;
  raw.special =
    kind === 'projectile'
      ? {
          template: 'projectile',
          damage: 5,
          knockback: 16,
          growth: 14,
          angle: [90, 30],
          startup: 10,
          recovery: 18,
          speed: 45,
          size: 10,
          life: 70,
        }
      : kind === 'leap'
        ? {
            template: 'leap',
            damage: 7,
            knockback: 28,
            growth: 40,
            angle: [20, 100],
            hitbox: { x: 4, y: 36, w: 26, h: 30 },
            startup: 5,
            active: 12,
            recovery: 20,
            speed: 60,
          }
        : {
            template: 'dash',
            damage: 8,
            knockback: 26,
            growth: 40,
            angle: [80, 60],
            hitbox: { x: 12, y: 22, w: 26, h: 32 },
            startup: 9,
            active: 12,
            recovery: 16,
            speed: 45,
          };
}

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

/** A bright colour from a place on the colour wheel (0 to 360). */
function wheelColor(hue: number, light: number): string {
  const h = ((hue % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * light - 1)) * 0.85;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = light - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const hex = (v: number) =>
    Math.round((v + m) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

const NAME_START = ['Rusty', 'Bolt', 'Clank', 'Fizz', 'Gizmo', 'Scrap', 'Zap', 'Tin', 'Rivet', 'Sprocket', 'Dent', 'Wobble'];
const NAME_END = ['', ' Jr', 'bot', '-o-Tron', ' Prime', 'zilla', ' the Bold', ' 3000', 'ster'];

/** Roll a random character, and keep rolling until one is fair. */
function randomCharacter(): Raw {
  for (let attempt = 0; attempt < 60; attempt++) {
    const next = structuredClone(templateJson) as Raw;
    next.name = `${pick(NAME_START)}${pick(NAME_END)}`;
    next.author = raw.author;
    const hue = Math.random() * 360;
    next.colors = { body: wheelColor(hue, 0.5), trim: wheelColor(hue + 140 + Math.random() * 80, 0.62) };
    const look: Raw = {};
    for (const part of Object.keys(LOOK_OPTIONS) as (keyof typeof LOOK_OPTIONS)[]) {
      look[part] = pick(LOOK_OPTIONS[part]);
    }
    next.look = look;

    // Start every stat low, then hand out the rest of the 100 points at random.
    const stats: Record<string, number> = { speed: 8, power: 8, weight: 8, jump: 8, reach: 8, size: 4 };
    let left = BUDGET - 44;
    while (left > 0) {
      const s = pick(STAT_NAMES);
      if (stats[s] < Math.min(STAT_MAX[s], 32)) {
        stats[s]++;
        left--;
      }
    }
    next.stats = stats;

    // Nudge every move a little, so no two rolls fight the same.
    const moves = next.moves as Record<string, Raw>;
    for (const move of Object.values(moves)) {
      const scale = 0.85 + Math.random() * 0.35;
      move.damage = Math.max(1, Math.round((move.damage as number) * scale));
      move.growth = Math.round((move.growth as number) * scale);
      move.startup = Math.max(2, (move.startup as number) + Math.floor(Math.random() * 3) - 1);
      move.recovery = Math.max(4, (move.recovery as number) + Math.floor(Math.random() * 5) - 2);
    }
    const saved = raw;
    raw = next;
    (next.special as Raw).template = pick(['dash', 'leap', 'projectile']);
    fixSpecial();
    raw = saved;
    if (validateCharacter(next).ok) return next;
  }
  return structuredClone(templateJson) as Raw;
}

/**
 * Put a character in the form. Its picture, its video frames and the names
 * of its attacks stay only when they are given, so they never move to
 * another character.
 */
function load(
  next: Raw,
  nextPicture: string | null = null,
  nextPack: ClipPack | null = null,
  names: Record<string, string> = {},
): void {
  raw = structuredClone(next);
  picture = nextPicture;
  pack = nextPack;
  moveNames = names;
  build();
}

function drawBox(ctx: CanvasRenderingContext2D, r: Rect, color: string): void {
  const x = toPx(r.left);
  const y = toPx(r.top);
  ctx.strokeStyle = color;
  ctx.strokeRect(x + 0.5, y + 0.5, toPx(r.right) - x - 1, toPx(r.bottom) - y - 1);
}

function drawPreview(): void {
  const canvas = root?.querySelector('#cr-canvas') as HTMLCanvasElement | null;
  const c: CharacterDef | null = report.character;
  if (!canvas || !root?.classList.contains('open')) return;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#2b1b3d';
  ctx.fillRect(0, 0, 240, 150);
  ctx.fillStyle = '#6b4a3a';
  ctx.fillRect(0, 120, 240, 30);
  ctx.fillStyle = '#d9621f';
  ctx.fillRect(0, 120, 240, 4);
  if (!c) return;

  // Pose a fighter in the middle of the chosen move, looping forever.
  const state = createState({ stage: junkyard, chars: [c, c] });
  const f = state.fighters[0];
  f.x = fromPx(80);
  f.y = fromPx(120);
  const m = getMove(c, SLOT[previewMove]);
  if (m) {
    const length = moveLength(m) + 20;
    const frame = (previewTick >> 1) % length;
    if (frame < moveLength(m)) {
      f.action = Action.Attack;
      f.move = SLOT[previewMove];
      f.moveFrame = frame;
      if (AIR_MOVES.includes(previewMove)) f.grounded = false;
    }
    if (c.special.kind === 'projectile' && previewMove === 'special' && frame >= m.startup) {
      const sp = c.special;
      const x = f.x + (c.bodyW + sp.size) / 2 + sp.speed * (frame - m.startup);
      const box = projectileBox(Math.round(x), f.y - Math.round((c.bodyH * 6) / 10), sp.size);
      ctx.fillStyle = c.colors.trim;
      ctx.fillRect(toPx(box.left), toPx(box.top), toPx(sp.size), toPx(sp.size));
      drawBox(ctx, box, '#ff3b3b');
    }
  }
  // From its picture when it has one, else from the kit.
  drawFighterArt(ctx, c, poseOf(f, c, previewTick), toPx(f.x), toPx(f.y), 1, false);
  drawBox(ctx, hurtbox(f, c), '#51cf66');
  const hit = activeHitbox(f, c);
  if (hit) drawBox(ctx, hit, '#ff3b3b');
}

export function isCreatorOpen(): boolean {
  return !!root?.classList.contains('open');
}

export function closeCreator(): void {
  root?.classList.remove('open');
}

export function openCreator(): void {
  if (!root) return;
  root.classList.add('open');
  build();
}

/** Open the creator with a fighter that was made somewhere else, to change its numbers. */
export function openCreatorWith(
  next: Raw,
  nextPicture: string | null,
  nextPack: ClipPack | null,
  names: Record<string, string>,
): void {
  if (!root) return;
  root.classList.add('open');
  load(next, nextPicture, nextPack, names);
  root.scrollTop = 0;
}

/** Set the creator up. `changed` is called when the saved characters change. */
export function initCreator(changed: () => void): void {
  onChange = changed;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  root = document.createElement('div');
  root.id = 'creator';
  document.body.appendChild(root);

  root.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement | HTMLSelectElement;
    const path = el.dataset.path;
    if (!path) return;
    const isNumber = el.type === 'number' || el.type === 'range';
    if (path === 'super.name' && raw.super === undefined) raw.super = {};
    if (path.endsWith('.style') && el.value === '') {
      delete (getPath(raw, path.slice(0, -'.style'.length)) as Raw).style;
      scheduleRefresh();
      return;
    }
    setPath(raw, path, isNumber ? Math.round(Number(el.value)) : el.value);
    if (path === 'special.template') {
      fixSpecial();
      build();
      return;
    }
    scheduleRefresh();
  });

  root.addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement | HTMLInputElement;
    if (el.id === 'cr-start' && el.value !== '') {
      // Copy an existing fighter's numbers as a starting point.
      const c = roster[Number(el.value)];
      load({ ...toRaw(c), name: `${c.name} 2`.slice(0, 24), author: raw.author });
    } else if (el.id === 'cr-saved' && el.value !== '') {
      const found = loadSaved().find((c) => c.name === el.value);
      if (found) load(found, savedPicture(el.value), packOf(el.value));
    } else if (el.id === 'cr-file') {
      const file = (el as HTMLInputElement).files?.[0];
      if (!file) return;
      void file.text().then((text) => {
        try {
          load(JSON.parse(text) as Raw);
          message(`Loaded ${file.name}.`);
        } catch {
          message('That file is not a character file.');
        }
      });
    }
  });

  root.addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    if (el.dataset.preview) {
      previewMove = el.dataset.preview as MoveKey;
      refresh();
    } else if (el.dataset.own) {
      // Start the new attack as a copy of the one it borrowed.
      const name = el.dataset.own as ExtraMoveName;
      const moves = raw.moves as Raw;
      moves[name] = structuredClone(moves[BORROWS[name]]);
      build();
    } else if (el.dataset.borrow) {
      delete (raw.moves as Raw)[el.dataset.borrow];
      build();
    } else if (el.id === 'cr-nopicture') {
      picture = null;
      pack = null;
      build();
    } else if (el.id === 'cr-random') {
      load(randomCharacter());
      message('A random fair character. Change anything you like.');
    } else if (el.id === 'cr-close') {
      closeCreator();
    } else if (el.id === 'cr-save' && report.ok) {
      try {
        saveCharacter(raw, picture);
      } catch (error) {
        message(error instanceof Error ? error.message : 'The fighter could not be saved.');
        return;
      }
      const name = String(raw.name);
      // The video frames go to the browser's database, which answers a moment later.
      void savePack(name, pack).then(
        () => onChange(),
        (error: unknown) => message(error instanceof Error ? error.message : 'The animations could not be saved.'),
      );
      onChange();
      build();
      message(`${name} is saved in this browser. Close this screen and pick it on the title screen.`);
    } else if (el.id === 'cr-download') {
      const blob = new Blob([JSON.stringify(raw, null, 2)], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'character.json';
      link.click();
      URL.revokeObjectURL(link.href);
    } else if (el.id === 'cr-load') {
      (root!.querySelector('#cr-file') as HTMLInputElement).click();
    } else if (el.id === 'cr-delete') {
      const pick = (root!.querySelector('#cr-saved') as HTMLSelectElement).value;
      if (pick) {
        deleteSaved(pick);
        void savePack(pick, null);
        onChange();
        build();
        message(`${pick} was deleted from this browser.`);
      }
    }
  });

  const animate = () => {
    previewTick++;
    drawPreview();
    requestAnimationFrame(animate);
  };
  requestAnimationFrame(animate);
}
