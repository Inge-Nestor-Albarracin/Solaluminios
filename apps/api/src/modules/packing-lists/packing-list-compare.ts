import type { PackingPack } from './packing-list-excel.js';

// What the packing list says against what was registered (docs/bitacora.md#packing-list).
// Bundles are matched by reference and color, and within them by profiles
// per bundle (the QTY of the chip), so «16*6 + 1*5» is complete only with 16
// bundles of 6 and one of 5.

// Color names of the packing list and of the container cost Excel → the chip
// color code (docs/bitacora.md#chips-serializados). Compared without dots, spaces,
// accents or case: «P.Black» = «pblack». In the cost Excel (user, 16/12/2026):
// Negro = NP (Negro pintura), Blanco = BP (Blanco pintura), Mate = BM (Blanco
// mate).
const COLOR_CHIP_CODES: Record<string, string> = {
  PBLACK: 'C1',
  PNEGRA: 'C1',
  PNEGRO: 'C1',
  BLACK: 'C1',
  NEGRO: 'C1',
  SILVER: 'C2',
  MATE: 'C2',
  PWHITE: 'C3',
  PBLANCA: 'C3',
  PBLANCO: 'C3',
  WHITE: 'C3',
  BLANCO: 'C3',
  CRUDO: 'C4',
  CHAMPAGNE: 'C5',
  CHAMPANA: 'C5',
  CHAMPAN: 'C5',
  BRILLO: 'C6',
};

export const colorKey = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();

export const colorChipCode = (colorText: string): string | null => COLOR_CHIP_CODES[colorKey(colorText)] ?? null;

// Catalog codes a packing list REF can be, in order: the code as written
// (S351, SLU82, A009, T094, 3771), then without «SLU» (SLU1101 is the 1101 of
// the catalog), the same rule the chips follow.
export function referenceCandidates(referenceText: string): string[] {
  const code = referenceText.trim().toUpperCase();
  const withoutSlu = /^SLU\d/.test(code) ? code.slice(3) : null;
  return withoutSlu ? [code, withoutSlu] : [code];
}

export interface CatalogItem {
  id: string;
  code: string;
  description: string | null;
}

export interface ResolvedLine {
  rowNumber: number;
  referenceText: string;
  colorText: string;
  totalPieces: number | null;
  packs: PackingPack[];
  reference: CatalogItem | null;
  finish: CatalogItem | null;
}

export interface FoundBundle {
  id: string;
  epc: string;
  referenceId: string;
  finishId: string;
  reference: CatalogItem;
  finish: CatalogItem;
  // Profiles per bundle printed on the chip (QTY).
  pieces: number;
  consecutive: number;
}

export interface SizeCount {
  pieces: number;
  bundles: number;
}

export interface Tally {
  bundles: number;
  pieces: number;
  sizes: SizeCount[];
}

export type GroupStatus = 'COMPLETE' | 'PENDING' | 'MISSING' | 'EXTRA' | 'DIFFERENT' | 'NOT_IN_LIST';

export interface ComparisonGroup {
  key: string;
  reference: CatalogItem;
  finish: CatalogItem;
  rows: number[];
  expected: Tally;
  found: Tally;
  missing: Tally;
  extra: Tally;
  // Consecutives not read, when some chips were read and all of them are
  // within 1..expected bundles (the consecutive starts at 1 per reference
  // and color). Nothing read: null (every number would be listed).
  missingConsecutives: number[] | null;
  status: GroupStatus;
}

export interface UnresolvedLine {
  rowNumber: number;
  referenceText: string;
  colorText: string;
  expected: Tally;
  reason: string;
}

const tally = (sizes: Map<number, number>): Tally => {
  const list = [...sizes.entries()].filter(([, b]) => b > 0).sort((a, b) => b[1] - a[1] || b[0] - a[0]).map(([pieces, bundles]) => ({ pieces, bundles }));
  return {
    bundles: list.reduce((acc, s) => acc + s.bundles, 0),
    pieces: list.reduce((acc, s) => acc + s.bundles * s.pieces, 0),
    sizes: list,
  };
};

const add = (map: Map<number, number>, pieces: number, bundles: number) => map.set(pieces, (map.get(pieces) ?? 0) + bundles);

export const expectedTally = (packs: PackingPack[]) => {
  const sizes = new Map<number, number>();
  for (const pack of packs) add(sizes, pack.pieces, pack.bundles);
  return tally(sizes);
};

const MAX_CONSECUTIVES = 60;

export function comparePackingList(lines: ResolvedLine[], bundles: FoundBundle[]) {
  const groups = new Map<string, { reference: CatalogItem; finish: CatalogItem; rows: number[]; expected: Map<number, number>; found: Map<number, number>; consecutives: number[] }>();
  const unresolved: UnresolvedLine[] = [];
  const group = (reference: CatalogItem, finish: CatalogItem) => {
    const key = `${reference.id}|${finish.id}`;
    let entry = groups.get(key);
    if (!entry) {
      entry = { reference, finish, rows: [], expected: new Map(), found: new Map(), consecutives: [] };
      groups.set(key, entry);
    }
    return entry;
  };

  for (const line of lines) {
    if (!line.reference || !line.finish) {
      const reason = [
        line.reference ? null : `La referencia ${line.referenceText} no está en el catálogo`,
        line.finish ? null : `El color «${line.colorText}» no corresponde a ningún color del catálogo`,
      ].filter(Boolean).join('; ');
      unresolved.push({ rowNumber: line.rowNumber, referenceText: line.referenceText, colorText: line.colorText, expected: expectedTally(line.packs), reason });
      continue;
    }
    const entry = group(line.reference, line.finish);
    entry.rows.push(line.rowNumber);
    for (const pack of line.packs) add(entry.expected, pack.pieces, pack.bundles);
  }
  for (const bundle of bundles) {
    const entry = group(bundle.reference, bundle.finish);
    add(entry.found, bundle.pieces, 1);
    entry.consecutives.push(bundle.consecutive);
  }

  const result: ComparisonGroup[] = [];
  for (const [key, entry] of groups) {
    const missing = new Map<number, number>();
    const extra = new Map<number, number>();
    for (const pieces of new Set([...entry.expected.keys(), ...entry.found.keys()])) {
      const diff = (entry.expected.get(pieces) ?? 0) - (entry.found.get(pieces) ?? 0);
      if (diff > 0) add(missing, pieces, diff);
      if (diff < 0) add(extra, pieces, -diff);
    }
    const expected = tally(entry.expected);
    const found = tally(entry.found);
    const missingTally = tally(missing);
    const extraTally = tally(extra);
    let missingConsecutives: number[] | null = null;
    if (expected.bundles > 0 && missingTally.bundles > 0 && entry.consecutives.length > 0 && entry.consecutives.every((c) => c >= 1 && c <= expected.bundles)) {
      const read = new Set(entry.consecutives);
      const list: number[] = [];
      for (let n = 1; n <= expected.bundles; n++) if (!read.has(n)) list.push(n);
      missingConsecutives = list.length > 0 && list.length <= MAX_CONSECUTIVES ? list : null;
    }
    const status: GroupStatus =
      expected.bundles === 0
        ? 'NOT_IN_LIST'
        : found.bundles === 0
          ? 'PENDING'
          : missingTally.bundles > 0 && extraTally.bundles > 0
            ? 'DIFFERENT'
            : missingTally.bundles > 0
              ? 'MISSING'
              : extraTally.bundles > 0
                ? 'EXTRA'
                : 'COMPLETE';
    result.push({ key, reference: entry.reference, finish: entry.finish, rows: entry.rows, expected, found, missing: missingTally, extra: extraTally, missingConsecutives, status });
  }
  // In the order of the packing list; chips not in it at the end.
  result.sort((a, b) => (a.rows[0] ?? Number.MAX_SAFE_INTEGER) - (b.rows[0] ?? Number.MAX_SAFE_INTEGER) || a.reference.code.localeCompare(b.reference.code) || a.finish.code.localeCompare(b.finish.code));

  const sum = (pick: (g: ComparisonGroup) => Tally) => ({
    bundles: result.reduce((acc, g) => acc + pick(g).bundles, 0),
    pieces: result.reduce((acc, g) => acc + pick(g).pieces, 0),
  });
  const unresolvedExpected = {
    bundles: unresolved.reduce((acc, u) => acc + u.expected.bundles, 0),
    pieces: unresolved.reduce((acc, u) => acc + u.expected.pieces, 0),
  };
  const expected = sum((g) => g.expected);
  const missing = sum((g) => g.missing);
  return {
    totals: {
      // Every row of the packing list, also those that could not be matched.
      expected: { bundles: expected.bundles + unresolvedExpected.bundles, pieces: expected.pieces + unresolvedExpected.pieces },
      found: sum((g) => g.found),
      missing: { bundles: missing.bundles + unresolvedExpected.bundles, pieces: missing.pieces + unresolvedExpected.pieces },
      extra: sum((g) => g.extra),
    },
    groups: result,
    unresolved,
  };
}
