// Check arena levels for fairness, like the workshop does:
//
//   npm run check-level                      (all built-in levels)
//   npm run check-level -- "FFL1:junkyard:MY LEVEL:..."   (one level code)
//
// It prints FAIR or NOT FAIR for each level, with the reasons. The exit code
// is 1 when a level is not fair, or when the code is not a level code.

import { pathToFileURL } from 'node:url';
import { checkLevel, describeReport } from '../src/arena/check';
import { LEVELS, levelFromCode } from '../src/arena/levels';
import type { LevelDef } from '../src/arena/types';

/** The lines for one level, and whether it is fair. */
export function checkOne(level: LevelDef): { ok: boolean; lines: string[] } {
  const report = checkLevel(level);
  const lines = [`${report.ok ? 'FAIR    ' : 'NOT FAIR'}  ${level.name}  (${describeReport(report)})`];
  for (const e of report.errors) lines.push(`          error: ${e}`);
  for (const w of report.warnings) lines.push(`          note:  ${w}`);
  return { ok: report.ok, lines };
}

/** Check the levels that the arguments name: a level code, or all built-in levels. */
export function checkLevels(args: string[]): { ok: boolean; lines: string[] } {
  const code = args.join(' ').trim();
  let levels: LevelDef[] = LEVELS;
  if (code !== '') {
    const level = levelFromCode(code);
    if (!level) return { ok: false, lines: ['NOT FAIR  That is not a level code. A level code starts with FFL1:'] };
    levels = [level];
  }
  const lines: string[] = [];
  let ok = true;
  for (const level of levels) {
    const one = checkOne(level);
    ok &&= one.ok;
    lines.push(...one.lines);
  }
  return { ok, lines };
}

// Check only when this file is run directly, not when a test imports it.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = checkLevels(process.argv.slice(2));
  for (const line of result.lines) console.log(line);
  process.exit(result.ok ? 0 : 1);
}
