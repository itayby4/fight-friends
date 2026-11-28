// Checks character files from the command line:
//
//   npm run check-character -- path/to/character.json
//
// Prints a report for each file. Exits with code 1 if any is not allowed.

import { readFileSync } from 'node:fs';
import { formatReport, validateCharacter } from '../src/balance/validate';

const paths = process.argv.slice(2);
if (paths.length === 0) {
  console.error('Usage: npm run check-character -- <character.json> [more files]');
  process.exit(2);
}

let allFair = true;
for (const path of paths) {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    console.log(`${path}\n  Problem: cannot read this file as JSON (${(e as Error).message})`);
    console.log('  Result: NOT ALLOWED\n');
    allFair = false;
    continue;
  }
  const report = validateCharacter(raw);
  if (!report.ok) allFair = false;
  console.log(`${path}\n${formatReport(report)}\n`);
}
process.exit(allFair ? 0 : 1);
