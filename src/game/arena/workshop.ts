// The level workshop: make an arena level, check that it is fair, play it,
// save it in this browser, or send it to a friend as a code.
//
// The level is drawn big on a canvas. The pieces are in one column on the
// left. The fairness check runs a moment after each change, and its result is
// at the top of the right column, over the buttons.

import { checkLevel, describeReport, type LevelReport } from '../../arena/check';
import { LEVELS, THEMES, cleanLevel, emptyLevel, levelFromCode, levelToCode } from '../../arena/levels';
import { COLS, ROWS, TILE, TOP, Tile, type LevelDef } from '../../arena/types';
import { WEAPONS, WEAPON_ORDER } from '../../arena/weapons';
import { cellAt, drawLevelPreview, drawTiles, spriteOf, spriteUrl, text, themeOf } from './art';
import { deleteSavedLevel, loadSavedLevels, saveLevel } from './levelstore';

export interface WorkshopHost {
  /** Play this level now. The level is fair. */
  play(level: LevelDef): void;
  /** The saved levels changed. */
  changed(): void;
}

/** One piece of the palette. */
interface Piece {
  ch: string;
  name: string;
  /** For the hover text. */
  note: string;
  /** Tiles and the eraser paint along a drag. Things go down one per click. */
  drag: boolean;
}

const PIECES: Piece[] = [
  { ch: '#', name: 'BLOCK', note: 'Solid ground.', drag: true },
  { ch: '=', name: 'PLATFORM', note: 'Stand on it. Jump up through it. Down and jump drops through it.', drag: true },
  { ch: 'G', name: 'GLASS', note: 'Stops fighters. A shot breaks it.', drag: true },
  { ch: 'S', name: 'START POINT', note: 'A fighter starts here. A level needs 2 to 8.', drag: false },
  { ch: '?', name: 'ANY WEAPON', note: 'A random weapon each round.', drag: false },
  ...WEAPON_ORDER.map((ch) => ({ ch, name: WEAPONS[ch].name, note: WEAPONS[ch].note, drag: false })),
  { ch: '.', name: 'ERASE', note: 'Clears a tile. A right click does it too.', drag: true },
];

/** Letters that only the challenges use. The workshop takes them out. */
const CHALLENGE_ONLY = /[oxF]/g;

const CSS = `
#workshop { position: fixed; inset: 0; z-index: 21; display: none; flex-direction: column;
  background: rgba(18,12,28,0.97); color: #f1e9ff; font: 14px "Courier New", monospace; }
#workshop.open { display: flex; }
#workshop .ws-top { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding: 12px 16px; }
#workshop h1 { font-size: 22px; margin: 0; color: #ffd43b; flex: none; }
#workshop label { display: flex; align-items: center; gap: 6px; color: #b9a7d6; }
#workshop input, #workshop select, #workshop textarea { background: #2b1b3d; color: #fff; border: 2px solid #4a3163;
  font: bold 14px "Courier New", monospace; padding: 6px 8px; }
#workshop input:focus, #workshop select:focus, #workshop textarea:focus { outline: none; border-color: #ffd43b; }
#workshop #ws-name { width: 210px; letter-spacing: 1px; }
#workshop .ws-gap { flex: 1; }
#workshop button { background: #ffd43b; color: #1a1423; border: 0; padding: 9px 12px; cursor: pointer;
  font: bold 14px "Courier New", monospace; }
#workshop button.plain { background: #4a3163; color: #fff; }
#workshop button:disabled { opacity: 0.35; cursor: default; }
#workshop .ws-main { flex: 1; min-height: 0; display: grid; grid-template-columns: 200px minmax(0, 1fr);
  gap: 16px; padding: 0 16px 16px; }
#workshop .ws-tools { display: flex; flex-direction: column; gap: 2px; overflow-y: auto; min-height: 0; }
#workshop .ws-tools button { display: flex; align-items: center; gap: 8px; background: none; color: #cdbfe6;
  border: 2px solid transparent; padding: 3px 6px; text-align: left; font-weight: normal; font-size: 13px; flex: none; }
#workshop .ws-tools button:hover { background: #2b1b3d; color: #fff; }
#workshop .ws-tools button.on { border-color: #ffd43b; background: #2b1b3d; color: #fff; font-weight: bold; }
#workshop .ws-ic { width: 32px; height: 24px; flex: none; display: flex; align-items: center; justify-content: center; }
#workshop .ws-ic img { image-rendering: pixelated; display: block; }
#workshop .ws-ic b { font-size: 18px; color: #ffd43b; }
#workshop .ws-stage { min-width: 0; min-height: 0; display: flex; flex-direction: column; align-items: center; }
#workshop .ws-board { position: relative; }
#workshop canvas { display: block; image-rendering: pixelated; border: 2px solid #4a3163; cursor: crosshair; touch-action: none; }
#workshop .ws-hint { color: #b9a7d6; font-size: 13px; margin: 6px 0 10px; min-height: 18px; text-align: center; }
#workshop .ws-hint b { color: #fff; }
#workshop .ws-bar { display: flex; gap: 14px; align-items: stretch; min-width: min(100%, 640px); }
#workshop .ws-side { flex: none; width: 320px; display: grid; grid-template-columns: 1fr 1fr; gap: 6px; align-content: start; }
#workshop .ws-side button.big { grid-column: span 2; font-size: 17px; padding: 12px; }
#workshop .ws-msg { grid-column: span 2; }
#workshop .ws-check { flex: 1; min-width: 0; height: 128px; box-sizing: border-box; overflow-y: auto; border: 3px solid #4a3163; padding: 8px 12px; }
#workshop .ws-check.ok { border-color: #51cf66; }
#workshop .ws-check.bad { border-color: #ff5d8f; }
#workshop .ws-verdict { font-size: 24px; font-weight: bold; letter-spacing: 2px; }
#workshop .ws-check.ok .ws-verdict { color: #51cf66; }
#workshop .ws-check.bad .ws-verdict { color: #ff5d8f; }
#workshop .ws-sum { color: #cdbfe6; font-size: 12px; margin-top: 4px; }
#workshop .ws-check ul { margin: 8px 0 0; padding-left: 18px; }
#workshop .ws-check li { margin: 3px 0; }
#workshop .ws-check li.err { color: #fff; }
#workshop .ws-check li.err::marker { color: #ff5d8f; }
#workshop .ws-check li.warn { color: #9d8bbd; }
#workshop .ws-msg { min-height: 18px; color: #ffd43b; }
#workshop .ws-msg.bad { color: #ff8787; }
#workshop .ws-code { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(460px, 90%);
  background: #22163a; border: 3px solid #ffd43b; padding: 14px; box-shadow: 0 8px 0 rgba(0,0,0,0.4); }
#workshop .ws-code p { margin: 0 0 8px; color: #fff; font-weight: bold; }
#workshop .ws-code textarea { width: 100%; height: 96px; box-sizing: border-box; font-size: 11px; word-break: break-all; resize: vertical; }
#workshop .ws-row { display: flex; gap: 6px; margin-top: 8px; }
#workshop .ws-code .ws-msg { margin-top: 8px; }
@media (max-width: 900px) {
  #workshop { overflow: auto; }
  #workshop .ws-main { display: flex; flex-direction: column; }
  #workshop .ws-tools { flex-direction: row; flex-wrap: wrap; overflow: visible; }
  #workshop .ws-bar { flex-direction: column; min-width: 0; width: 100%; }
  #workshop .ws-side { width: auto; }
}
`;

let root: HTMLDivElement | null = null;
let canvas: HTMLCanvasElement | null = null;
let owner: WorkshopHost = { play: () => undefined, changed: () => undefined };

/** The level on the table. Its rows are always 22 rows of 40 known letters. */
let level: LevelDef = emptyLevel();
/** The name of the saved level that this one came from, or was last saved as. */
let savedName: string | null = null;
/** True when the level has changes that are not saved. */
let dirty = false;
let piece = '#';
let report: LevelReport | null = null;
let checkTimer = 0;

let raf = 0;
let frame = 0;
let hover: { col: number; row: number } | null = null;
/** The letter that a press paints, while the mouse button is down. */
let stroke: { ch: string; drag: boolean; last: { col: number; row: number } } | null = null;

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"]/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function $<T extends HTMLElement = HTMLElement>(selector: string): T | null {
  return root?.querySelector<T>(selector) ?? null;
}

function say(message: string, bad = false): void {
  const el = $('.ws-msg');
  if (!el) return;
  el.textContent = message;
  el.classList.toggle('bad', bad);
}

// ── The palette ──────────────────────────────────────────────

/** A picture of one tile in the colours of the current look. */
function tileIcon(ch: string): string {
  const cv = document.createElement('canvas');
  cv.width = TILE;
  cv.height = 12;
  const ctx = cv.getContext('2d')!;
  const tiles = new Array<number>(COLS * ROWS).fill(Tile.Empty);
  tiles[0] = ch === '#' ? Tile.Solid : ch === 'G' ? Tile.Glass : Tile.OneWay;
  // The tile is drawn at the top of a level. Move it so its middle is in the picture.
  ctx.translate(0, -TOP + (ch === '=' ? 3 : 0));
  drawTiles(ctx, tiles, themeOf(level.theme));
  return cv.toDataURL();
}

function iconHtml(p: Piece): string {
  if (p.ch === '#' || p.ch === '=' || p.ch === 'G') {
    return `<img data-tile="${esc(p.ch)}" src="${tileIcon(p.ch)}" width="32" height="24" alt="">`;
  }
  if (WEAPONS[p.ch]) {
    const img = spriteOf(p.ch);
    // Whole steps only, so the pixels stay square.
    const k = Math.max(1, Math.floor(Math.min(32 / img.width, 24 / img.height)));
    return `<img src="${spriteUrl(p.ch)}" width="${img.width * k}" height="${img.height * k}" alt="">`;
  }
  return `<b>${p.ch === '.' ? '✕' : esc(p.ch)}</b>`;
}

function buildTools(): string {
  return PIECES.map(
    (p) => `<button data-piece="${esc(p.ch)}" title="${esc(p.note)}"${p.ch === piece ? ' class="on"' : ''}>
      <span class="ws-ic">${iconHtml(p)}</span><span>${esc(p.name)}</span></button>`,
  ).join('');
}

/** The tile pictures follow the look. */
function refreshTileIcons(): void {
  root?.querySelectorAll<HTMLImageElement>('img[data-tile]').forEach((img) => {
    img.src = tileIcon(img.dataset.tile ?? '#');
  });
}

function pick(ch: string): void {
  piece = ch;
  root?.querySelectorAll<HTMLElement>('[data-piece]').forEach((el) => el.classList.toggle('on', el.dataset.piece === ch));
  showWhere();
}

// ── The level ────────────────────────────────────────────────

/**
 * Take a level onto the table. Returns false when challenge things (cans,
 * turrets, flags) had to be taken out.
 */
function load(def: LevelDef, fromSaved: string | null): boolean {
  const clean = cleanLevel(def);
  const before = clean.rows.join('');
  clean.rows = clean.rows.map((row) => row.replace(CHALLENGE_ONLY, '.'));
  level = clean;
  savedName = fromSaved;
  dirty = false;
  const name = $<HTMLInputElement>('#ws-name');
  if (name) name.value = level.name;
  const look = $<HTMLSelectElement>('#ws-look');
  if (look) look.value = level.theme;
  refreshTileIcons();
  runCheck();
  const whole = clean.rows.join('') === before;
  say(whole ? '' : 'Cans, turrets and flags are for challenges, so they were taken out.');
  return whole;
}

function setCell(col: number, row: number, ch: string): boolean {
  const line = level.rows[row];
  if (!line || line[col] === ch) return false;
  level.rows[row] = line.slice(0, col) + ch + line.slice(col + 1);
  return true;
}

/** Paint every cell on the line from `a` to `b`, so a fast drag leaves no gaps. */
function paintLine(a: { col: number; row: number }, b: { col: number; row: number }, ch: string): boolean {
  let changed = false;
  const steps = Math.max(Math.abs(b.col - a.col), Math.abs(b.row - a.row));
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 0 : i / steps;
    const col = Math.round(a.col + (b.col - a.col) * t);
    const row = Math.round(a.row + (b.row - a.row) * t);
    if (setCell(col, row, ch)) changed = true;
  }
  return changed;
}

function changed(): void {
  dirty = true;
  say('');
  window.clearTimeout(checkTimer);
  // The check takes some milliseconds: run it when the mouse rests, not on every cell of a drag.
  checkTimer = window.setTimeout(runCheck, 150);
}

// ── The check ────────────────────────────────────────────────

function runCheck(): void {
  window.clearTimeout(checkTimer);
  checkTimer = 0;
  report = checkLevel(level);
  const box = $('.ws-check');
  if (box) {
    box.className = `ws-check ${report.ok ? 'ok' : 'bad'}`;
    const items = [
      ...report.errors.map((e) => `<li class="err">${esc(e)}</li>`),
      ...report.warnings.map((w) => `<li class="warn">${esc(w)}</li>`),
    ].join('');
    box.innerHTML = `<div class="ws-verdict">${report.ok ? 'FAIR' : 'NOT FAIR'}</div>
      <div class="ws-sum">${esc(describeReport(report))}</div>
      ${items ? `<ul>${items}</ul>` : ''}`;
  }
  refreshButtons();
}

/** The check is up to date: a click right after a change must not use an old result. */
function freshReport(): LevelReport {
  if (checkTimer || !report) runCheck();
  return report!;
}

function refreshButtons(): void {
  const fair = !!report?.ok;
  const play = $<HTMLButtonElement>('[data-do="play"]');
  if (play) play.disabled = !fair;
  const save = $<HTMLButtonElement>('[data-do="save"]');
  if (save) save.disabled = !fair;
  const del = $<HTMLButtonElement>('[data-do="delete"]');
  const name = cleanLevel(level).name;
  if (del) del.style.display = loadSavedLevels().some((l) => l.name === name) ? '' : 'none';
}

// ── Start from ───────────────────────────────────────────────

function refreshSources(): void {
  const select = $<HTMLSelectElement>('#ws-from');
  if (!select) return;
  const saved = loadSavedLevels();
  select.innerHTML = `<option value="">START FROM...</option>
    <optgroup label="BUILT-IN">${LEVELS.map((l, i) => `<option value="b${i}">${esc(l.name)}</option>`).join('')}</optgroup>
    ${saved.length > 0 ? `<optgroup label="YOUR LEVELS">${saved.map((l) => `<option value="s${esc(l.name)}">${esc(l.name)}</option>`).join('')}</optgroup>` : ''}
    <option value="empty">EMPTY</option>`;
  select.value = '';
}

function startFrom(value: string): void {
  const select = $<HTMLSelectElement>('#ws-from');
  // The list is a menu: it always shows "START FROM...", so the same choice works twice.
  if (select) select.value = '';
  let next: LevelDef | null = null;
  let fromSaved: string | null = null;
  if (value === 'empty') next = emptyLevel();
  else if (value.startsWith('b')) next = LEVELS[Number(value.slice(1))] ?? null;
  else if (value.startsWith('s')) {
    next = loadSavedLevels().find((l) => l.name === value.slice(1)) ?? null;
    fromSaved = next ? next.name : null;
  }
  if (!next) return;
  if (dirty && !window.confirm('Leave this level? Your changes are not saved.')) return;
  load(next, fromSaved);
}

// ── The buttons ──────────────────────────────────────────────

function play(): void {
  if (!freshReport().ok) return;
  const chosen = cleanLevel(level);
  closeWorkshop();
  owner.play(chosen);
}

function save(): void {
  if (!freshReport().ok) return;
  const clean = cleanLevel(level);
  if (LEVELS.some((l) => l.name === clean.name)) {
    say('A built-in level has this name. Type a new name.', true);
    $<HTMLInputElement>('#ws-name')?.focus();
    return;
  }
  const taken = loadSavedLevels().some((l) => l.name === clean.name);
  if (taken && clean.name !== savedName && !window.confirm(`You have a level named ${clean.name}. Replace it?`)) return;
  saveLevel(clean);
  const kept = loadSavedLevels().find((l) => l.name === clean.name);
  if (!kept || kept.rows.join('') !== clean.rows.join('')) {
    say('This browser could not save the level. Copy its code instead.', true);
    return;
  }
  level.name = clean.name;
  const name = $<HTMLInputElement>('#ws-name');
  if (name) name.value = clean.name;
  savedName = clean.name;
  dirty = false;
  owner.changed();
  refreshSources();
  refreshButtons();
  say('Saved.');
}

function remove(): void {
  const name = cleanLevel(level).name;
  if (!window.confirm(`Delete your level ${name} from this browser?`)) return;
  deleteSavedLevel(name);
  savedName = null;
  dirty = true;
  owner.changed();
  refreshSources();
  refreshButtons();
  say('Deleted. It stays here until you load another level.');
}

function showCodePanel(html: string): void {
  const panel = $('.ws-code');
  if (!panel) return;
  panel.innerHTML = html;
  panel.style.display = html ? '' : 'none';
}

function copyCode(): void {
  const code = levelToCode(level);
  const fallback = (): void => {
    showCodePanel(`<p>Copy this code and send it to a friend:</p>
      <textarea id="ws-code-out" readonly>${esc(code)}</textarea>
      <div class="ws-row"><button class="plain" data-do="panel-close">DONE</button></div>`);
    const box = $<HTMLTextAreaElement>('#ws-code-out');
    box?.focus();
    box?.select();
    say('Copy the code from the box.');
  };
  if (!navigator.clipboard?.writeText) return fallback();
  navigator.clipboard.writeText(code).then(() => {
    showCodePanel('');
    say('Code copied. Send it to a friend.');
  }, fallback);
}

function askCode(): void {
  showCodePanel(`<p>Paste a level code:</p>
    <textarea id="ws-code-in" spellcheck="false" placeholder="FFL1:..."></textarea>
    <div class="ws-row"><button data-do="code-load">LOAD</button><button class="plain" data-do="panel-close">CANCEL</button></div>
    <div class="ws-msg"></div>`);
  $<HTMLTextAreaElement>('#ws-code-in')?.focus();
  say('');
}

function useCode(): void {
  const text = $<HTMLTextAreaElement>('#ws-code-in')?.value ?? '';
  const def = levelFromCode(text);
  if (!def) {
    say(text.trim() === '' ? 'Paste a code first.' : 'That is not a level code. A level code starts with FFL1:', true);
    return;
  }
  if (dirty && !window.confirm('Leave this level? Your changes are not saved.')) return;
  showCodePanel('');
  if (load(def, null)) say('Code loaded.');
  // The level is not in this browser yet: closing it now would lose it.
  dirty = true;
}

// ── Drawing ──────────────────────────────────────────────────

/** Make the canvas as big as its place allows. */
function fit(): void {
  const stage = $('.ws-stage');
  if (!canvas || !stage) return;
  const hint = $('.ws-hint');
  const bar = $('.ws-bar');
  const w = stage.clientWidth - 4;
  // The hint (with its margins) and the bar of the check and the buttons stay under the canvas.
  const h = stage.clientHeight - (hint?.offsetHeight ?? 18) - 16 - (bar?.offsetHeight ?? 128) - 4;
  // A narrow screen puts everything in one column that scrolls: fit the width only.
  let scale = window.innerWidth <= 900 ? w / 640 : Math.min(w / 640, h / 360);
  if (!(scale > 0)) scale = 1;
  const width = Math.floor(640 * scale);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${Math.floor(360 * scale)}px`;
  // The bar is as wide as the canvas, so the check sits right under the level.
  if (bar) bar.style.width = window.innerWidth <= 900 ? '' : `${width + 4}px`;
}

function draw(): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  drawLevelPreview(ctx, level, frame, true);
  // Number the start points in the order the check counts them.
  let n = 0;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (level.rows[r][c] !== 'S') continue;
      n++;
      text(ctx, String(n), c * TILE + TILE / 2, Math.max(8, TOP + (r + 1) * TILE - 47), 10, '#ffd43b');
    }
  }
  if (hover) {
    ctx.strokeStyle = stroke?.ch === '.' || piece === '.' ? '#ff5d8f' : '#ffd43b';
    ctx.lineWidth = 1;
    ctx.strokeRect(hover.col * TILE + 0.5, TOP + hover.row * TILE + 0.5, TILE - 1, TILE - 1);
  }
}

function loop(): void {
  raf = requestAnimationFrame(loop);
  frame++;
  draw();
}

/** The line under the canvas: the piece in the hand and the tile under the mouse. */
function showWhere(): void {
  const el = $('#ws-where');
  if (!el) return;
  const name = PIECES.find((p) => p.ch === piece)?.name ?? '';
  el.innerHTML = `<b>${esc(name)}</b>${hover ? ` · column ${hover.col + 1}, row ${hover.row + 1}` : ''}`;
}

function cellOf(e: PointerEvent): { col: number; row: number } | null {
  if (!canvas || canvas.clientWidth === 0) return null;
  const box = canvas.getBoundingClientRect();
  const x = ((e.clientX - box.left - canvas.clientLeft) * 640) / canvas.clientWidth;
  const y = ((e.clientY - box.top - canvas.clientTop) * 360) / canvas.clientHeight;
  return cellAt(x, y);
}

// ── Wiring ───────────────────────────────────────────────────

function wireCanvas(cv: HTMLCanvasElement): void {
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    const cell = cellOf(e);
    if (!cell) return;
    const erase = e.button === 2 || piece === '.';
    const p = PIECES.find((q) => q.ch === piece);
    stroke = { ch: erase ? '.' : piece, drag: erase || !!p?.drag, last: cell };
    cv.setPointerCapture(e.pointerId);
    if (setCell(cell.col, cell.row, stroke.ch)) changed();
  });
  cv.addEventListener('pointermove', (e) => {
    const cell = cellOf(e);
    const moved = cell?.col !== hover?.col || cell?.row !== hover?.row;
    hover = cell;
    if (moved) showWhere();
    if (!stroke || !stroke.drag || !cell) return;
    if (paintLine(stroke.last, cell, stroke.ch)) changed();
    stroke.last = cell;
  });
  const end = (): void => {
    stroke = null;
  };
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('pointerleave', () => {
    if (stroke) return;
    hover = null;
    showWhere();
  });
}

/** Set the workshop up. Call once. */
export function initWorkshop(host: { play(level: LevelDef): void; changed(): void }): void {
  owner = host;
  if (root) return;
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);
  root = document.createElement('div');
  root.id = 'workshop';
  root.innerHTML = `
    <div class="ws-top">
      <h1>LEVEL WORKSHOP</h1>
      <label>NAME <input id="ws-name" type="text" maxlength="20" autocomplete="off" spellcheck="false"></label>
      <label>LOOK <select id="ws-look">${THEMES.map((t) => `<option value="${t}">${t.toUpperCase()}</option>`).join('')}</select></label>
      <select id="ws-from" aria-label="Start from"></select>
      <span class="ws-gap"></span>
      <button class="plain" data-do="close">CLOSE (ESC)</button>
    </div>
    <div class="ws-main">
      <div class="ws-tools">${buildTools()}</div>
      <div class="ws-stage">
        <div class="ws-board">
          <canvas width="640" height="360"></canvas>
          <div class="ws-code" style="display:none"></div>
        </div>
        <div class="ws-hint"><span id="ws-where"></span> · left click paints · right click erases</div>
        <div class="ws-bar">
          <div class="ws-check"></div>
          <div class="ws-side">
            <button class="big" data-do="play">PLAY THIS LEVEL</button>
            <button data-do="save">SAVE</button>
            <button class="plain" data-do="delete">DELETE</button>
            <button class="plain" data-do="copy">COPY LEVEL CODE</button>
            <button class="plain" data-do="code">USE A CODE</button>
            <div class="ws-msg"></div>
          </div>
        </div>
      </div>
    </div>`;
  document.body.appendChild(root);
  canvas = root.querySelector('canvas');
  if (canvas) wireCanvas(canvas);

  root.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-do],[data-piece]');
    if (!el) return;
    if (el.dataset.piece !== undefined) return pick(el.dataset.piece);
    const action = el.dataset.do;
    if (action === 'close') closeWorkshop();
    else if (action === 'play') play();
    else if (action === 'save') save();
    else if (action === 'delete') remove();
    else if (action === 'copy') copyCode();
    else if (action === 'code') askCode();
    else if (action === 'code-load') useCode();
    else if (action === 'panel-close') {
      showCodePanel('');
      say('');
    }
  });

  root.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.id !== 'ws-name') return;
    // Only the letters that a level name may have, in capitals.
    const clean = el.value.toUpperCase().replace(/[^A-Z0-9 ]/g, '').slice(0, 20);
    if (clean !== el.value) {
      const at = Math.min(clean.length, el.selectionStart ?? clean.length);
      el.value = clean;
      el.setSelectionRange(at, at);
    }
    level.name = clean;
    dirty = true;
    refreshButtons();
  });

  root.addEventListener('change', (e) => {
    const el = e.target as HTMLSelectElement;
    if (el.id === 'ws-look') {
      level.theme = el.value;
      dirty = true;
      refreshTileIcons();
    } else if (el.id === 'ws-from' && el.value) startFrom(el.value);
  });

  // While the workshop is open, no key reaches the game. Typing in the
  // fields still works: the browser types the letter after this.
  window.addEventListener(
    'keydown',
    (e) => {
      if (!isWorkshopOpen()) return;
      e.stopImmediatePropagation();
      const target = e.target as HTMLElement | null;
      if (e.code === 'Escape') {
        e.preventDefault();
        if ($('.ws-code')?.style.display !== 'none') {
          showCodePanel('');
          say('');
        } else closeWorkshop();
      } else if (e.code === 'Enter' && target?.id === 'ws-code-in' && !e.shiftKey) {
        e.preventDefault();
        useCode();
      } else if (e.code === 'Enter' && target?.id === 'ws-name') {
        target.blur();
      }
    },
    true,
  );
  window.addEventListener('resize', () => {
    if (isWorkshopOpen()) fit();
  });
  window.addEventListener('pointerup', () => {
    stroke = null;
  });
}

/** Open the workshop, with this level on the table, or with the one that was there. */
export function openWorkshop(start?: LevelDef): void {
  if (!root) return;
  root.classList.add('open');
  refreshSources();
  showCodePanel('');
  if (start) {
    const name = cleanLevel(start).name;
    load(start, loadSavedLevels().some((l) => l.name === name) ? name : null);
  } else {
    // The level that was left on the table, with its changes.
    const wasDirty = dirty;
    load(level, savedName);
    dirty = wasDirty;
  }
  pick(piece);
  hover = null;
  showWhere();
  fit();
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(loop);
}

export function closeWorkshop(): void {
  if (!root) return;
  root.classList.remove('open');
  cancelAnimationFrame(raf);
  raf = 0;
  stroke = null;
  hover = null;
  window.clearTimeout(checkTimer);
  checkTimer = 0;
}

export function isWorkshopOpen(): boolean {
  return !!root?.classList.contains('open');
}
