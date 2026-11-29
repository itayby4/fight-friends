// Small helpers for turning AI video into sprite frames. They call ffmpeg
// (which must be installed) and work on raw RGBA pixels in memory.

import { execFileSync } from 'node:child_process';

/** Read a picture or a video's frames as raw RGBA. */
export function readFrames(file, { fps, width, height } = {}) {
  const probe = execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file,
  ]).toString().trim().split(',').map(Number);
  const w = width ?? probe[0];
  const h = height ?? probe[1];
  const filters = [];
  if (fps) filters.push(`fps=${fps}`);
  if (width || height) filters.push(`scale=${w}:${h}:flags=area`);
  const args = ['-v', 'error', '-i', file];
  if (filters.length) args.push('-vf', filters.join(','));
  args.push('-f', 'rawvideo', '-pix_fmt', 'rgba', '-');
  const buf = execFileSync('ffmpeg', args, { maxBuffer: 1 << 30 });
  const size = w * h * 4;
  const frames = [];
  for (let at = 0; at + size <= buf.length; at += size) frames.push(buf.subarray(at, at + size));
  return { w, h, frames };
}

/** Write raw RGBA pixels as a PNG. */
export function writePng(file, w, h, rgba) {
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', '-',
    '-frames:v', '1', file,
  ], { input: Buffer.from(rgba) });
}

/**
 * True for background: bright green, or anything close to the green of
 * the first corner pixel.
 */
export function isGreen(r, g, b) {
  return g > 120 && g > r * 1.45 && g > b * 1.45;
}

/** Turn the green background see-through, and soften green edges. */
export function keyGreen(rgba) {
  const out = Buffer.from(rgba);
  for (let i = 0; i < out.length; i += 4) {
    const r = out[i], g = out[i + 1], b = out[i + 2];
    if (isGreen(r, g, b)) {
      out[i + 3] = 0;
    } else if (g > r && g > b) {
      // A green fringe on an edge: pull the green down.
      out[i + 1] = Math.max(r, b);
    }
  }
  return out;
}

/** The box around the solid pixels: {x0, y0, x1, y1}, or null if empty. */
export function solidBox(rgba, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rgba[(y * w + x) * 4 + 3] > 128) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}
