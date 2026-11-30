// Turns AI video clips of a fighter into sprite strips the game can play.
//
//   node scripts/anim/build-clips.mjs <folder with clips> <character folder> [height factor]
//
// The folder holds one short video per action (idle.mp4, run.mp4, side.mp4
// and so on, see CLIPS below), all starting from the same picture of the
// fighter on a flat background. For every clip this tool:
//
//   1. removes the background and anything that is not the fighter
//      (sparks and other effects the video model likes to add);
//   2. finds the part of the clip where the action really happens, and the
//      one frame where it reaches furthest (the "peak");
//   3. keeps a handful of frames: some before the peak, the peak, some after;
//   4. writes them side by side into <character folder>/anim/<clip>.png.
//
// The game then stretches "before", "peak" and "after" over the real
// startup, active and recovery time of each move, so the timing of a fight
// never depends on how fast the video happened to be.
//
// Needs ffmpeg on the PATH.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLIPS, PX, cutClip, targetHeight } from './clip-cutter.mjs';

const [clipDir, charDir, factorArg] = process.argv.slice(2);
if (!clipDir || !charDir) {
  console.error('Usage: node scripts/anim/build-clips.mjs <folder with clips> <character folder> [height factor]');
  process.exit(2);
}

// Optional hand fixes from swaps.json in the clips folder: { "jump": { "37": 38 } }
// puts video frame 38 where frame 37 was picked (for a blurry frame).
const swapFile = join(clipDir, 'swaps.json');
const SWAPS = existsSync(swapFile) ? JSON.parse(readFileSync(swapFile, 'utf8')) : {};

const character = JSON.parse(readFileSync(join(charDir, 'character.json'), 'utf8'));
const targetH = targetHeight(character, Number(factorArg ?? 1.05));
const outDir = join(charDir, 'anim');
mkdirSync(outDir, { recursive: true });

const clips = {};
for (const name of Object.keys(CLIPS)) {
  const file = join(clipDir, `${name}.mp4`);
  if (!existsSync(file)) {
    console.log(`${name.padEnd(8)} (no clip)`);
    continue;
  }
  const { png, meta, frames } = cutClip(name, file, targetH, SWAPS[name] ?? {});
  writeFileSync(join(outDir, `${name}.png`), png);
  clips[name] = meta;
  const marks = (meta.a !== undefined ? ` peak at ${meta.a}` : meta.apex !== undefined ? ` apex at ${meta.apex}` : '') + ` strange ${meta.strange}`;
  console.log(`${name.padEnd(8)} ${meta.n} frames, ${meta.w}x${meta.h}${marks}  (video frames ${frames.join(' ')})`);
}
writeFileSync(join(outDir, 'anim.json'), JSON.stringify({ px: PX, clips }, null, 1) + '\n');
console.log(`Wrote ${join(outDir, 'anim.json')}`);
