// Decides whether a character is fair. Every character that enters a fight
// must pass this check, whoever made it.

import {
  BUDGET,
  CharacterError,
  loadCharacter,
  MOVE_NAMES,
  STAT_NAMES,
  type CharacterDef,
} from '../sim/character';
import { checkCombos, COMBO_DAMAGE_LIMIT, COMBO_MAX_HITS, type ComboReport } from './combos';
import { formatCost, MOVE_BUDGET, MOVE_CAP, moveCost, specialCost } from './cost';

export interface MoveCostLine {
  move: string;
  /** Tenths of a point. */
  cost: number;
}

export interface CharacterReport {
  ok: boolean;
  /** Rules the character breaks. Empty when ok. */
  errors: string[];
  /** Things worth knowing that are not against the rules. */
  warnings: string[];
  /** The character, when its file could be read. Use it only if ok. */
  character: CharacterDef | null;
  statTotal: number;
  moveCosts: MoveCostLine[];
  moveTotal: number;
  /** What the combo finder found, when the file could be read. */
  combos: ComboReport | null;
}

/** Check a character file against every fairness rule. Never throws. */
export function validateCharacter(raw: unknown): CharacterReport {
  const report: CharacterReport = {
    ok: false,
    errors: [],
    warnings: [],
    character: null,
    statTotal: 0,
    moveCosts: [],
    moveTotal: 0,
    combos: null,
  };

  let c: CharacterDef;
  try {
    c = loadCharacter(raw);
  } catch (e) {
    if (!(e instanceof CharacterError)) throw e;
    report.errors.push(e.message);
    return report;
  }
  report.character = c;

  report.statTotal = STAT_NAMES.reduce((sum, name) => sum + c.stats[name], 0);
  if (report.statTotal < BUDGET) {
    report.warnings.push(`${BUDGET - report.statTotal} stat points are not spent`);
  }

  for (const name of MOVE_NAMES) {
    report.moveCosts.push({ move: name, cost: moveCost(c.spec.moves[name]) });
  }
  report.moveCosts.push({ move: 'special', cost: specialCost(c.spec.special) });

  for (const line of report.moveCosts) {
    report.moveTotal += line.cost;
    if (line.cost > MOVE_CAP) {
      report.errors.push(
        `the ${line.move} move costs ${formatCost(line.cost)} points, but one move may cost at most ` +
          `${formatCost(MOVE_CAP)}. Make it weaker, smaller or slower`,
      );
    }
  }
  if (report.moveTotal > MOVE_BUDGET) {
    report.errors.push(
      `the moves cost ${formatCost(report.moveTotal)} points together, but the move budget is ` +
        `${formatCost(MOVE_BUDGET)}`,
    );
  } else if (MOVE_BUDGET - report.moveTotal >= 100) {
    report.warnings.push(
      `${formatCost(MOVE_BUDGET - report.moveTotal)} move points are not spent`,
    );
  }

  // Combo rule: no endless combos, and no combo that takes too much at once.
  report.combos = checkCombos(c);
  report.errors.push(...report.combos.errors);

  report.ok = report.errors.length === 0;
  return report;
}

/** Check a character and return it, or throw with every broken rule listed. */
export function requireFairCharacter(raw: unknown): CharacterDef {
  const report = validateCharacter(raw);
  if (!report.ok || !report.character) {
    throw new CharacterError(`This character is not allowed: ${report.errors.join('; ')}`);
  }
  return report.character;
}

/** A report people can read, for the command line and the character maker. */
export function formatReport(report: CharacterReport): string {
  const lines: string[] = [];
  const c = report.character;
  lines.push(c ? `${c.name} by ${c.author}` : 'Character could not be read');
  if (c) {
    lines.push(`  Stats: ${report.statTotal} of ${BUDGET} points`);
    for (const name of STAT_NAMES) lines.push(`    ${name.padEnd(8)}${c.stats[name]}`);
    lines.push(
      `  Moves: ${formatCost(report.moveTotal)} of ${formatCost(MOVE_BUDGET)} points ` +
        `(one move: at most ${formatCost(MOVE_CAP)})`,
    );
    for (const line of report.moveCosts) {
      lines.push(`    ${line.move.padEnd(8)}${formatCost(line.cost)}`);
    }
    if (report.combos) {
      const { strongest, longest } = report.combos;
      lines.push(
        `  Combos: strongest found does ${formatCost(strongest.damage)}% in ${strongest.hits} hits ` +
          `(limit ${formatCost(COMBO_DAMAGE_LIMIT)}%), longest is ${longest.hits} hits ` +
          `(limit ${COMBO_MAX_HITS - 1})`,
      );
    }
  }
  for (const warning of report.warnings) lines.push(`  Note: ${warning}`);
  for (const error of report.errors) lines.push(`  Problem: ${error}`);
  lines.push(report.ok ? '  Result: FAIR' : '  Result: NOT ALLOWED');
  return lines.join('\n');
}
