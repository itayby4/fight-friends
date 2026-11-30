// Cuts one AI video clip into a strip of frames, and says how good it is.
//
//   node scripts/anim/cut-one.mjs <video> <clip name> <height in strip pixels> <strip.png>
//
// It prints one line of JSON: { "meta": ..., "report": ... }. `meta` is the
// line of the clip for anim.json. `report` holds the numbers of a check
// without a person (see cutClip in clip-cutter.mjs).
//
// The forge server runs this tool once for each clip, as its own process, so
// that the heavy pixel work does not stop the server.
//
// Needs ffmpeg on the PATH.

import { writeFileSync } from 'node:fs';
import { cutClip } from './clip-cutter.mjs';

const [video, name, heightArg, out] = process.argv.slice(2);
const height = Number(heightArg);
if (!video || !name || !out || !(height > 0)) {
  console.error('Usage: node scripts/anim/cut-one.mjs <video> <clip name> <height in strip pixels> <strip.png>');
  process.exit(2);
}

try {
  const { png, meta, report } = cutClip(name, video, height);
  writeFileSync(out, png);
  console.log(JSON.stringify({ meta, report }));
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
