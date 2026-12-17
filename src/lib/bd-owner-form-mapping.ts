import type { SellLine } from "./owner-sell-allocation";

export type OwnerTarget = { sheet: string; cell: string; basisPoints: number };
export type OwnerFormMapping = Record<string, OwnerTarget[]>;

const FULL_SHARE = 10_000;

function targetFrom(value: unknown): OwnerTarget {
  if (!value || typeof value !== "object") throw new Error("Invalid workbook target.");
  const { sheet, cell, basisPoints } = value as Partial<OwnerTarget>;
  if (typeof sheet !== "string" || !sheet || typeof cell !== "string" ||
      !Number.isInteger(basisPoints) || basisPoints! < 1 || basisPoints! > FULL_SHARE) {
    throw new Error("Set a worksheet, cell and positive share for each split.");
  }
  return { sheet, cell: cell.trim().toUpperCase(), basisPoints: basisPoints! };
}

function validCell(cell: string): boolean {
  const match = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(cell);
  if (!match) return false;
  const column = Array.from(match[1]).reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);
  return column <= 16_384 && Number(match[2]) <= 1_048_576;
}

export function ownerLineAllocations(line: SellLine, targets: OwnerTarget[], sheets: string[]) {
  if (!Number.isSafeInteger(line.cents) || line.cents < 0 || !targets.length) {
    throw new Error(line.code + " needs a valid sell allocation and at least one target.");
  }
  const seen = new Set<string>();
  let share = 0;
  for (const target of targets) {
    if (!sheets.includes(target.sheet) || !validCell(target.cell) ||
        !Number.isInteger(target.basisPoints) || target.basisPoints < 1 || target.basisPoints > FULL_SHARE) {
      throw new Error(line.code + " has an invalid worksheet, cell or share.");
    }
    const key = JSON.stringify([target.sheet, target.cell]);
    if (seen.has(key)) throw new Error(line.code + " maps to the same cell twice.");
    seen.add(key);
    share += target.basisPoints;
  }
  if (share !== FULL_SHARE) throw new Error(line.code + " splits must add to 100%.");

  // Split a safe integer without multiplying the whole amount by 10,000.
  const wholeShares = Math.floor(line.cents / FULL_SHARE);
  const remainder = line.cents % FULL_SHARE;
  const portions = targets.map((target, index) => {
    const numerator = remainder * target.basisPoints;
    return {
      ...target,
      index,
      cents: wholeShares * target.basisPoints + Math.floor(numerator / FULL_SHARE),
      remainder: numerator % FULL_SHARE,
    };
  });
  const ranked = [...portions].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const difference = line.cents - portions.reduce((sum, portion) => sum + portion.cents, 0);
  for (let i = 0; i < difference; i++) ranked[i].cents++;
  return portions;
}

export function readOwnerMapping(raw: unknown, fingerprint: string, expectedCodes: string[]): OwnerFormMapping {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Invalid mapping file.");
  if ("version" in raw) {
    const file = raw as { version?: unknown; workbookSha256?: unknown; mapping?: unknown };
    if (file.version !== 1 || file.workbookSha256 !== fingerprint) {
      throw new Error("This mapping version belongs to a different workbook.");
    }
    if (!file.mapping || typeof file.mapping !== "object" || Array.isArray(file.mapping)) {
      throw new Error("Invalid mapping file.");
    }
    raw = file.mapping;
  }

  const source = raw as Record<string, unknown>;
  const mapping: OwnerFormMapping = Object.create(null);
  for (const code of expectedCodes) {
    if (!Object.prototype.hasOwnProperty.call(source, code)) continue;
    const value = source[code];
    // Retain support for unversioned single-cell mappings from earlier exports.
    mapping[code] = Array.isArray(value)
      ? value.map(targetFrom)
      : [targetFrom({ ...(value as object), basisPoints: FULL_SHARE })];
  }
  return mapping;
}
