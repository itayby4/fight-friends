// The work of scripts/anim/build-clips.mjs as a module: it cuts one AI video
// clip of a fighter into a strip of frames. See build-clips.mjs for what the
// steps are. The forge server uses it too (through cut-one.mjs).
//
// Needs ffmpeg on the PATH.

import { execFileSync } from 'node:child_process';

/** Screen pixels per game pixel: the game draws at three times its own size. */
export const PX = 3;

/**
 * What each clip is, and how to find its peak:
 *   fwd = reaches furthest forward, up = reaches highest, diff = differs most from standing.
 */
export const CLIPS = {
  idle: { kind: 'loop', from: 0, min: 36, max: 96, step: 3, fps: 8 },
  run: { kind: 'loop', from: 20, min: 8, max: 44, step: 2, fps: 12 },
  jump: { kind: 'air' },
  hurt: { kind: 'attack', peak: 'diff', before: 0, after: 4, early: true },
  neutral: { kind: 'attack', peak: 'fwd', before: 3, after: 4 },
  side: { kind: 'attack', peak: 'fwd', before: 5, after: 6 },
  up: { kind: 'attack', peak: 'up', before: 4, after: 5 },
  down: { kind: 'attack', peak: 'fwd', before: 4, after: 5 },
  dash: { kind: 'attack', peak: 'fwd', before: 4, after: 5 },
  special: { kind: 'attack', peak: 'fwd', before: 5, after: 6 },
  super: { kind: 'attack', peak: 'fwd', before: 7, after: 7 },
  grab: { kind: 'attack', peak: 'fwd', before: 3, after: 4 },
  air: { kind: 'airattack', peak: 'fwd', before: 3, after: 4 },
  airUp: { kind: 'airattack', peak: 'up', before: 3, after: 4 },
  airDown: { kind: 'airattack', peak: 'diff', before: 3, after: 4 },
  shield: { kind: 'hold', before: 3 },
  ledge: { kind: 'hold', before: 2, hang: true },
};

/**
 * The height of the standing fighter in strip pixels. `factor` (1.05 by
 * default) is how tall it is compared with its hit box; use more for
 * antennas or tall hats.
 */
export function targetHeight(character, factor = 1.05) {
  const bodyH = 54 - character.stats.size;
  return Math.round(bodyH * PX * factor);
}

export function probe(file) {
  return execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file,
  ]).toString().trim().split(',').map(Number);
}

/** The background colour: the top left corner of the first frame. */
export function keyColour(file) {
  const px = execFileSync('ffmpeg', [
    '-v', 'error', '-i', file, '-vf', 'crop=8:8:6:6,scale=1:1:flags=area', '-frames:v', '1',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ]);
  return [px[0], px[1], px[2]];
}

export function hex([r, g, b]) {
  return '0x' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** Read every frame, background removed, scaled to `size` pixels square. */
export function readClip(file, key, size) {
  const buf = execFileSync('ffmpeg', [
    '-v', 'error', '-i', file,
    '-vf', `format=rgba,colorkey=${hex(key)}:0.30:0.02,scale=${size}:${size}:flags=area`,
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-',
  ], { maxBuffer: 1 << 30 });
  const bytes = size * size * 4;
  const frames = [];
  for (let at = 0; at + bytes <= buf.length; at += bytes) frames.push(Buffer.from(buf.subarray(at, at + bytes)));
  return frames;
}

/** Hard edges, no background-coloured fringe, and only the biggest blob (the fighter). */
export function clean(rgba, size, key) {
  const n = size * size;
  const solid = new Uint8Array(n);
  for (let i = 0; i < n; i++) solid[i] = rgba[i * 4 + 3] >= 128 ? 1 : 0;
  // Edge pixels that are still close to the background colour go too.
  const near = (i) => {
    const dr = rgba[i * 4] - key[0];
    const dg = rgba[i * 4 + 1] - key[1];
    const db = rgba[i * 4 + 2] - key[2];
    return Math.sqrt(dr * dr + dg * dg + db * db) / 441 < 0.4;
  };
  for (let pass = 0; pass < 2; pass++) {
    const drop = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        if (!solid[i] || !near(i)) continue;
        const edge =
          x === 0 || y === 0 || x === size - 1 || y === size - 1 ||
          !solid[i - 1] || !solid[i + 1] || !solid[i - size] || !solid[i + size];
        if (edge) drop.push(i);
      }
    }
    for (const i of drop) solid[i] = 0;
  }
  // Label blobs and keep the biggest one (plus any nearly as big).
  const label = new Int32Array(n);
  const sizes = [0];
  const stack = [];
  for (let start = 0; start < n; start++) {
    if (!solid[start] || label[start]) continue;
    const id = sizes.length;
    let count = 0;
    label[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop();
      count++;
      const x = i % size;
      const y = (i - x) / size;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
          const j = ny * size + nx;
          if (solid[j] && !label[j]) {
            label[j] = id;
            stack.push(j);
          }
        }
      }
    }
    sizes.push(count);
  }
  const biggest = Math.max(...sizes);
  let x0 = size, y0 = size, x1 = -1, y1 = -1, area = 0;
  for (let i = 0; i < n; i++) {
    const keep = solid[i] && sizes[label[i]] >= biggest * 0.5;
    rgba[i * 4 + 3] = keep ? 255 : 0;
    if (!keep) continue;
    area++;
    const x = i % size;
    const y = (i - x) / size;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { rgba, x0, y0, x1, y1, area };
}

/** How different two frames are: pixels that are solid in one only, or clearly another colour. */
function difference(a, b, size) {
  let d = 0;
  for (let i = 0; i < size * size; i += 1) {
    const sa = a[i * 4 + 3];
    const sb = b[i * 4 + 3];
    if (sa !== sb) d += 2;
    else if (sa) {
      const c = Math.abs(a[i * 4] - b[i * 4]) + Math.abs(a[i * 4 + 1] - b[i * 4 + 1]) + Math.abs(a[i * 4 + 2] - b[i * 4 + 2]);
      if (c > 90) d += 1;
    }
  }
  return d;
}

/** Like `difference`, but `b` is flipped left to right around the column `ax`. */
function mirrorDifference(a, b, size, ax) {
  let d = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const mx = 2 * ax - x;
      const j = mx >= 0 && mx < size ? y * size + mx : -1;
      const sa = a[i * 4 + 3];
      const sb = j < 0 ? 0 : b[j * 4 + 3];
      if (sa !== sb) d += 2;
      else if (sa) {
        const c = Math.abs(a[i * 4] - b[j * 4]) + Math.abs(a[i * 4 + 1] - b[j * 4 + 1]) + Math.abs(a[i * 4 + 2] - b[j * 4 + 2]);
        if (c > 90) d += 1;
      }
    }
  }
  return d;
}

/**
 * How much of a frame is thin lines and spikes, from 0 to 1. Video models
 * like to add sparks, rings and flying objects on a hit; those are thin,
 * and a body is not. (Thin parts the fighter really has, such as antennas,
 * are in every frame, so they are measured on the first frame and allowed.)
 */
function thinness(f, size, R, erase = false) {
  const solid = (x, y) => x >= 0 && y >= 0 && x < size && y < size && f.rgba[(y * size + x) * 4 + 3] > 0;
  // Shrink the shape by R pixels, then grow it back: thin parts do not come back.
  const shrunk = new Uint8Array(size * size);
  for (let y = f.y0; y <= f.y1; y++) {
    for (let x = f.x0; x <= f.x1; x++) {
      let keep = 1;
      for (let dy = -R; dy <= R && keep; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          if (!solid(x + dx, y + dy)) {
            keep = 0;
            break;
          }
        }
      }
      shrunk[y * size + x] = keep;
    }
  }
  let thin = 0;
  for (let y = f.y0; y <= f.y1; y++) {
    for (let x = f.x0; x <= f.x1; x++) {
      if (!solid(x, y)) continue;
      let back = 0;
      for (let dy = -R; dy <= R && !back; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < size && ny < size && shrunk[ny * size + nx]) {
            back = 1;
            break;
          }
        }
      }
      if (!back) {
        thin++;
        // Erasing: used for a clip where the video drew a bar or a rope to hang from.
        if (erase) f.rgba[(y * size + x) * 4 + 3] = 0;
      }
    }
  }
  return thin / Math.max(1, f.area);
}

/** `count` indexes spread evenly from `from` up to (not including) `to`. */
function spread(from, to, count) {
  const len = to - from;
  if (len <= 0 || count <= 0) return [];
  if (len <= count) return Array.from({ length: len }, (_, i) => from + i);
  return Array.from({ length: count }, (_, i) => from + Math.floor((i * len) / count));
}

/**
 * Cut one clip. `targetH` is the height of the standing fighter in strip
 * pixels (see `targetHeight`). `swap` holds hand fixes: { "37": 38 } puts
 * video frame 38 where frame 37 was picked.
 *
 * Returns the strip as a PNG, its line for anim.json (`meta`), the video
 * frames that were kept, and `report`: numbers that tell a good clip from a
 * bad one (see the end of this function).
 */
export function cutClip(name, file, targetH, swap = {}) {
  let spec = CLIPS[name];
  if (!spec) throw new Error(`There is no clip named "${name}".`);
  const [vw] = probe(file);
  const key = keyColour(file);
  // First pass at a small size, just to measure the standing fighter.
  const small = clean(readClip(file, key, 160)[0], 160, key);
  const standing = ((small.y1 - small.y0 + 1) * vw) / 160;
  const size = Math.round((vw * targetH) / standing);
  // No fighter in the first frame, or only a speck: the numbers would ask for
  // a picture of a senseless size.
  if (!(size >= 48 && size <= 2400)) throw new Error('The first frame does not show the fighter on a flat background.');
  let frames = readClip(file, key, size).map((f) => clean(f, size, key));
  if (spec.hang) {
    // Rub out thin things (the bar the video drew), then keep the biggest blob again.
    frames = frames.map((f) => {
      thinness(f, size, 3, true);
      const g = clean(f.rgba, size, key);
      // A bar is much wider than a body: cut every row back to the body's width.
      const spans = [];
      for (let y = g.y0; y <= g.y1; y++) {
        let a = -1, b = -1;
        for (let x = g.x0; x <= g.x1; x++) {
          if (g.rgba[(y * size + x) * 4 + 3]) {
            if (a < 0) a = x;
            b = x;
          }
        }
        spans.push([a, b]);
      }
      const lower = spans.slice(Math.floor(spans.length * 0.35)).filter(([a]) => a >= 0);
      const left = Math.min(...lower.map(([a]) => a)) - 4;
      const right = Math.max(...lower.map(([, b]) => b)) + 4;
      for (let y = g.y0; y <= g.y1; y++) {
        for (let x = g.x0; x <= g.x1; x++) {
          if (x < left || x > right) g.rgba[(y * size + x) * 4 + 3] = 0;
        }
      }
      return clean(g.rgba, size, key);
    });
  }
  const first = frames[0];

  // Where the feet are in the first frame: that spot stays the fighter's position.
  let sum = 0;
  let count = 0;
  const band = Math.max(2, Math.round((first.y1 - first.y0) * 0.05));
  for (let y = first.y1 - band; y <= first.y1; y++) {
    for (let x = 0; x < size; x++) {
      if (first.rgba[(y * size + x) * 4 + 3]) {
        sum += x;
        count++;
      }
    }
  }
  const ax = Math.round(sum / Math.max(1, count));
  const ground = first.y1 + 1;

  // Frames with sparks or other added effects are "dirty": never used as the
  // peak, and swapped for a clean neighbour elsewhere.
  // Two sizes of "thin": fine spikes and sparks, and thicker rings and bars.
  // The result is 1 or more for a frame with an effect on it.
  const usual = [thinness(first, size, 2), thinness(first, size, 4)];
  const strange = frames.map((f) =>
    Math.max((thinness(f, size, 2) - usual[0]) / 0.006, (thinness(f, size, 4) - usual[1]) / 0.016, 0),
  );
  // An effect fades in and out, so the frames next to one are not trusted either.
  const dirty = strange.map((_, i) => {
    // Far more picture than one fighter: a burst, or the video drew him twice.
    if (frames[i].area > first.area * 1.45) return true;
    for (let d = -2; d <= 2; d++) if ((strange[i + d] ?? 0) > 1) return true;
    return false;
  });
  if (process.env.SHOW) console.log(name, dirty.map((d) => (d ? 'X' : '.')).join(''));
  const tidy = (list) =>
    list.map((i) => {
      if (!dirty[i]) return i;
      for (let d = 1; d <= 8; d++) {
        if (i + d < frames.length && !dirty[i + d]) return i + d;
        if (i - d >= 0 && !dirty[i - d]) return i - d;
      }
      return i;
    });
  const diff = frames.map((f) => difference(f.rgba, first.rgba, size));
  const fwd = frames.map((f) => f.x1 - ax);
  const up = frames.map((f) => ground - f.y0);
  const lift = frames.map((f) => ground - 1 - f.y1);
  const metric = { fwd, up, diff }[spec.peak ?? 'diff'];
  const argmax = (list, from, to) => {
    let best = -1;
    for (let i = from; i < to; i++) if (!dirty[i] && (best < 0 || list[i] > list[best])) best = i;
    if (best >= 0) return best;
    best = from;
    for (let i = from; i < to; i++) if (list[i] > list[best]) best = i;
    return best;
  };
  const last = frames.length;
  /** Frames to keep, and for each whether its feet are put back on the ground. */
  let pick = [];
  let peakFrame = -1;
  /** For a clip that should leave the ground: did it? */
  let leftGround = null;
  let grounded = false;
  const meta = {};

  if (spec.kind === 'loop') {
    const from = Math.min(spec.from, last - spec.min - 1);
    let best = from + spec.min;
    let bestDiff = Infinity;
    for (let b = from + spec.min; b <= Math.min(last - 1, from + spec.max); b++) {
      const d = difference(frames[b].rgba, frames[from].rgba, size);
      if (d < bestDiff) {
        bestDiff = d;
        best = b;
      }
    }
    for (let i = from; i < best; i += spec.step) pick.push(i);
    meta.loop = true;
    meta.fps = spec.fps;
  } else if (spec.kind === 'air' || spec.kind === 'airattack') {
    const apex = argmax(lift, 0, last);
    const airborne = lift[apex] > size * 0.02;
    leftGround = airborne;
    if (airborne) {
      const limit = Math.max(2, lift[apex] * 0.12);
      let s = apex;
      while (s > 0 && lift[s - 1] > limit) s--;
      let e = apex;
      while (e < last - 1 && lift[e + 1] > limit) e++;
      grounded = true;
      if (spec.kind === 'air') {
        const rise = spread(s, apex, 4);
        const fall = spread(apex + 1, e + 1, 4);
        pick = [...rise, apex, ...fall];
        meta.apex = rise.length;
      } else {
        const p = argmax(metric, s, e + 1);
        peakFrame = p;
        const before = spread(s, p, spec.before);
        const after = spread(p + 1, e + 1, spec.after);
        pick = [...before, p, ...after];
        meta.a = before.length;
        meta.b = before.length + 1;
      }
    } else {
      // The clip never left the ground: treat it as an ordinary attack.
      spec = { ...spec, kind: 'attack' };
    }
  }
  if (spec.kind === 'attack' || spec.kind === 'hold') {
    const searchTo = spec.early ? Math.min(last, 60) : last;
    let p = argmax(spec.kind === 'hold' ? diff : metric, 1, searchTo);
    if (spec.kind === 'hold') {
      // The first frame that is nearly as far from standing as the furthest one.
      const top = diff[p];
      p = diff.findIndex((d, i) => i > 0 && d >= top * 0.9);
    }
    peakFrame = p;
    const level = Math.max(1, diff[p]);
    let s = p;
    while (s > 0 && diff[s - 1] > level * 0.12) s--;
    let e = p;
    while (e < last - 1 && e < p + 36 && diff[e] > level * 0.15) e++;
    const before = spread(s, p, spec.before);
    const after = spec.kind === 'hold' ? [] : spread(p + 1, e + 1, spec.after);
    pick = [...before, p, ...after];
    meta.a = before.length;
    meta.b = before.length + 1;
  }
  if (spec.hang) meta.hang = true;

  pick = [...new Set(tidy(pick))].sort((x, y) => x - y);
  // Hand fixes: put another video frame where a blurry one was picked.
  pick = pick.map((i) => (swap[i] !== undefined ? Number(swap[i]) : i));
  if (meta.a !== undefined) {
    // Tidying may have moved frames: find the peak again by its video frame.
    const at = pick.indexOf(peakFrame);
    meta.a = at < 0 ? Math.min(meta.a, pick.length - 1) : at;
    meta.b = meta.a + 1;
  }
  meta.strange = Math.round(Math.max(...pick.map((i) => strange[i])) * 100) / 100;

  // Lay the chosen frames side by side, each with the fighter's spot at the same place.
  const placed = pick.map((i) => {
    const f = frames[i];
    // A jumping frame is put back on the ground: the game moves the fighter itself.
    // A hanging frame is lined up by its top instead: the hands hold the ledge.
    const oy = spec.hang ? f.y0 : grounded ? f.y1 + 1 : ground;
    return { f, oy };
  });
  let left = 0, right = 0, top = 0, bottom = 0;
  for (const { f, oy } of placed) {
    left = Math.min(left, f.x0 - ax);
    right = Math.max(right, f.x1 - ax);
    top = Math.min(top, f.y0 - oy);
    bottom = Math.max(bottom, f.y1 - oy);
  }
  const cw = right - left + 3;
  const ch = bottom - top + 3;
  const cx = 1 - left;
  const cy = 1 - top;
  const strip = Buffer.alloc(cw * placed.length * ch * 4);
  placed.forEach(({ f, oy }, k) => {
    for (let y = f.y0; y <= f.y1; y++) {
      for (let x = f.x0; x <= f.x1; x++) {
        const from = (y * size + x) * 4;
        if (!f.rgba[from + 3]) continue;
        const tx = k * cw + cx + (x - ax);
        const ty = cy + (y - oy);
        f.rgba.copy(strip, (ty * cw * placed.length + tx) * 4, from, from + 4);
      }
    }
  });
  // A small palette keeps the files small and the look flat, like pixel art.
  const png = execFileSync('ffmpeg', [
    '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${cw * placed.length}x${ch}`, '-i', '-',
    '-filter_complex', 'split[a][b];[a]palettegen=max_colors=48:reserve_transparent=1[p];[b][p]paletteuse=dither=none:alpha_threshold=128',
    '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-',
  ], { input: strip, maxBuffer: 1 << 28 });

  // Numbers for a check without a person. A video model sometimes zooms in,
  // turns the fighter around, moves it out of the picture or does nothing.
  const end = frames[last - 1];
  const tall = (f) => f.y1 - f.y0 + 1;
  const atEdge = (f) => f.x0 <= 1 || f.y0 <= 1 || f.x1 >= size - 2 || f.y1 >= size - 2;
  const sameWayRound = difference(end.rgba, first.rgba, size);
  const otherWayRound = mirrorDifference(end.rgba, first.rgba, size, ax);
  const round = (v) => Math.round(v * 100) / 100;
  const report = {
    /** Frames in the video. */
    frames: last,
    /** How far the pose goes from standing at most, as a share of the fighter's area. */
    action: round(Math.max(...diff) / Math.max(1, first.area)),
    /** Share of the kept frames in which the fighter touches the edge of the picture. */
    edge: round(pick.filter((i) => atEdge(frames[i])).length / Math.max(1, pick.length)),
    /** Share of all frames with an effect, a burst or a second fighter. */
    dirty: round(dirty.filter(Boolean).length / Math.max(1, last)),
    /** Height of the fighter in the last frame, compared with the first (a zoom changes it). */
    endHeight: round(tall(end) / Math.max(1, tall(first))),
    /** How different the last frame is from the first, as a share of the fighter's area. */
    endAway: round(sameWayRound / Math.max(1, first.area)),
    /** Below 1: the last frame looks more like the mirrored first frame than like the first frame. */
    endTurned: round(otherWayRound / Math.max(1, sameWayRound)),
    /** For a clip in the air: did the fighter leave the ground? Else null. */
    airborne: leftGround,
    /** The thin-lines number of the worst kept frame (1 or more: an effect). */
    strange: meta.strange,
  };
  return { png, meta: { w: cw, h: ch, ax: cx, ay: cy, n: placed.length, ...meta }, frames: pick, report };
}
