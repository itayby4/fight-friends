// Makes the start picture for the video clips of a fighter (step 2 of "Video
// frames" in docs/STYLE.md), or cleans a parts sheet.
//
//   node scripts/anim/start-frame.mjs frame <picture of the fighter> <out.png> [green|magenta]
//   node scripts/anim/start-frame.mjs sheet <parts sheet> <out.png> [longest side]
//
// "frame": the picture shows the whole fighter on one flat colour that the
// fighter does not wear. The tool cuts the fighter out and puts it small in
// the middle of a 1024 x 1024 picture, half the height, on bright green or
// bright magenta (give the same colour as the picture has). The room around the fighter is what keeps arms and
// jumps inside the video. It prints { "background", "height", "width" }.
//
// "sheet": the picture shows the six body parts on one flat colour. The tool
// makes the colour see-through and makes the picture smaller with hard
// pixels (512 pixels by default). It prints { "parts" }: how many separate
// shapes it found, and { "background" }: the flat colour to film this fighter
// on ("green", or "magenta" for a fighter with green on it).
//
// Needs ffmpeg on the PATH.

import { execFileSync } from 'node:child_process';
import { clean, hex, keyColour, probe } from './clip-cutter.mjs';

const SIDE = 1024;
/** The standing fighter fills this share of the height of the start picture. */
const TALL = 0.5;
/** And at most this share of its width. */
const WIDE = 0.42;
const FLAT = { green: [0, 255, 0], magenta: [255, 0, 255] };

const [mode, file, out, option] = process.argv.slice(2);
if (!['frame', 'sheet'].includes(mode) || !file || !out) {
  console.error('Usage: node scripts/anim/start-frame.mjs frame|sheet <picture> <out.png> [option]');
  process.exit(2);
}

/**
 * The picture as RGBA, with the flat colour of its corner made see-through.
 * A picture that already has a see-through corner is taken as it is.
 */
function readKeyed() {
  const [w, h] = probe(file);
  const corner = execFileSync('ffmpeg', [
    '-v', 'error', '-i', file, '-vf', 'format=rgba,crop=8:8:6:6,scale=1:1:flags=area', '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-',
  ]);
  const open = corner[3] < 128;
  // Far from every colour, so that nothing counts as "close to the background".
  const key = open ? [-999, -999, -999] : keyColour(file);
  // A square picture is the usual case. Another shape is put on a square.
  const side = Math.max(w, h);
  const pad = `pad=${side}:${side}:(ow-iw)/2:(oh-ih)/2:color=${open ? 'black@0' : hex(key)}`;
  const rgba = execFileSync('ffmpeg', [
    '-v', 'error', '-i', file,
    '-vf', open ? `format=rgba,${pad}` : `format=rgba,${pad},colorkey=${hex(key)}:0.30:0.02`,
    '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-',
  ], { maxBuffer: 1 << 30 });
  return { rgba: Buffer.from(rgba), side, key };
}

function writePng(rgba, w, h, target, extra = []) {
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', '-', ...extra, '-frames:v', '1', target,
  ], { input: rgba, maxBuffer: 1 << 28 });
}

/** How many pixels of the fighter are close to green, and to magenta. */
function countFlat(f, side) {
  let green = 0;
  let magenta = 0;
  for (let i = 0; i < side * side; i++) {
    if (!f.rgba[i * 4 + 3]) continue;
    const r = f.rgba[i * 4], g = f.rgba[i * 4 + 1], b = f.rgba[i * 4 + 2];
    if (g > 110 && g > r * 1.3 && g > b * 1.3) green++;
    if (r > 110 && b > 110 && g < r * 0.7 && g < b * 0.7) magenta++;
  }
  return { green, magenta };
}

try {
  const { rgba, side, key } = readKeyed();

  if (mode === 'sheet') {
    // Hard edges and no fringe, but all the parts stay (`clean` keeps only the biggest one).
    const n = side * side;
    let parts = 0;
    const seen = new Uint8Array(n);
    const stack = [];
    for (let i = 0; i < n; i++) rgba[i * 4 + 3] = rgba[i * 4 + 3] >= 128 ? 255 : 0;
    for (let start = 0; start < n; start++) {
      if (seen[start] || !rgba[start * 4 + 3]) continue;
      let count = 0;
      seen[start] = 1;
      stack.push(start);
      while (stack.length) {
        const i = stack.pop();
        count++;
        const x = i % side;
        for (const j of [i - 1, i + 1, i - side, i + side]) {
          if (j < 0 || j >= n || seen[j] || !rgba[j * 4 + 3]) continue;
          if ((j === i - 1 && x === 0) || (j === i + 1 && x === side - 1)) continue;
          seen[j] = 1;
          stack.push(j);
        }
      }
      // Specks are not parts.
      if (count > n * 0.004) parts++;
    }
    const longest = Math.max(64, Math.min(2048, Number(option) || 512));
    writePng(rgba, side, side, out, ['-vf', `scale=${longest}:${longest}:flags=neighbor`]);
    // The flat colour for the videos must be one that the fighter does not wear.
    const share = countFlat({ rgba }, side);
    console.log(JSON.stringify({ parts, background: share.green > share.magenta ? 'magenta' : 'green' }));
    process.exit(0);
  }

  const f = clean(rgba, side, key);
  const bw = f.x1 - f.x0 + 1;
  const bh = f.y1 - f.y0 + 1;
  if (f.x1 < 0 || f.area < side * side * 0.01) throw new Error('The picture does not show a fighter on a flat colour.');
  if (f.area > side * side * 0.8) throw new Error('The background of the picture is not one flat colour.');

  const share = countFlat(f, side);
  const background = option === 'green' || option === 'magenta' ? option : share.green > share.magenta ? 'magenta' : 'green';
  const flat = FLAT[background];

  const scale = Math.min((SIDE * TALL) / bh, (SIDE * WIDE) / bw);
  const tw = Math.max(1, Math.round(bw * scale));
  const th = Math.max(1, Math.round(bh * scale));
  const left = Math.round((SIDE - tw) / 2);
  const top = Math.round((SIDE - th) / 2);
  const canvas = Buffer.alloc(SIDE * SIDE * 4);
  for (let i = 0; i < SIDE * SIDE; i++) {
    canvas[i * 4] = flat[0];
    canvas[i * 4 + 1] = flat[1];
    canvas[i * 4 + 2] = flat[2];
    canvas[i * 4 + 3] = 255;
  }
  // Hard pixels: every pixel of the result takes the nearest pixel of the fighter.
  for (let y = 0; y < th; y++) {
    const sy = f.y0 + Math.min(bh - 1, Math.floor(y / scale));
    for (let x = 0; x < tw; x++) {
      const sx = f.x0 + Math.min(bw - 1, Math.floor(x / scale));
      const from = (sy * side + sx) * 4;
      if (!f.rgba[from + 3]) continue;
      const to = ((top + y) * SIDE + left + x) * 4;
      canvas[to] = f.rgba[from];
      canvas[to + 1] = f.rgba[from + 1];
      canvas[to + 2] = f.rgba[from + 2];
    }
  }
  writePng(canvas, SIDE, SIDE, out);
  console.log(JSON.stringify({ background, height: th, width: tw }));
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
