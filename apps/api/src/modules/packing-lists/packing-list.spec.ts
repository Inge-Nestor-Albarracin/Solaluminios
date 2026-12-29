import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { colorChipCode, comparePackingList, referenceCandidates, type CatalogItem, type FoundBundle, type ResolvedLine } from './packing-list-compare.js';
import { parsePackingRows, readPackingWorkbook } from './packing-list-excel.js';
import { arrivalChipCode } from './packing-lists.service.js';

// Rows as in «PACKING CONTENEDOR NOVIEMBRE 2.xlsx» (table from column C).
const sheet = [
  [],
  [null, null, 'REF      ', 'DESCRIPCIÓN', 'CANT TOTAL', 'PAQ*UNID', 'PAQ*UNID', 'PAQ*UNID'],
  [null, null, 3771, 'P.Black', 101, '16*6', '1*5', null],
  [null, null, 'A059', 'P.White', 223, '2*60', '1*53', '1*50'],
  [null, null, 'F06', 'Champagne', 21, null, '1*21', null],
  [null, null, 'SLU1101', 'Silver', 184, '23*8', null, null],
  [null, null, 'SLU177', 'P.Negra', 60, '2*30', null, null],
  [null, null, null, null, null, null, null, null],
];

describe('packing list Excel', () => {
  it('reads the rows by the column titles', () => {
    const result = parsePackingRows(sheet);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.rows).toEqual([
      { rowNumber: 3, referenceText: '3771', colorText: 'P.Black', totalPieces: 101, packs: [{ bundles: 16, pieces: 6 }, { bundles: 1, pieces: 5 }] },
      { rowNumber: 4, referenceText: 'A059', colorText: 'P.White', totalPieces: 223, packs: [{ bundles: 2, pieces: 60 }, { bundles: 1, pieces: 53 }, { bundles: 1, pieces: 50 }] },
      { rowNumber: 5, referenceText: 'F06', colorText: 'Champagne', totalPieces: 21, packs: [{ bundles: 1, pieces: 21 }] },
      { rowNumber: 6, referenceText: 'SLU1101', colorText: 'Silver', totalPieces: 184, packs: [{ bundles: 23, pieces: 8 }] },
      { rowNumber: 7, referenceText: 'SLU177', colorText: 'P.Negra', totalPieces: 60, packs: [{ bundles: 2, pieces: 30 }] },
    ]);
  });

  it('warns when CANT TOTAL differs and refuses unreadable cells', () => {
    const result = parsePackingRows([
      ['REF', 'DESCRIPCIÓN', 'CANT TOTAL', 'PAQ*UNID'],
      ['A009', 'Silver', 125, '3*30'],
      ['A011', 'Crudo', 30, 'treinta'],
      ['', 'Crudo', 30, '1*30'],
      ['TOTAL', '', 155, ''],
    ]);
    expect(result.rows).toHaveLength(1);
    expect(result.warnings[0]).toMatch(/Fila 2 \(A009 Silver\): la cantidad total dice 125 perfiles y los paquetes suman 90/);
    expect(result.errors).toEqual([
      'Fila 3 (A011 Crudo): «treinta» no tiene la forma paquetes*perfiles, por ejemplo 16*6',
      'Fila 4: falta la referencia (REF)',
    ]);
  });

  it('asks for the title row', () => {
    expect(parsePackingRows([['A', 'B'], [1, 2]]).errors[0]).toMatch(/fila de títulos/);
  });

  it('reads a real xlsx and refuses another file', async () => {
    const workbook = new ExcelJS.Workbook();
    const ws = workbook.addWorksheet('Hoja1');
    for (const row of sheet) ws.addRow(row);
    // A formula with its result and rich text, as Excel saves them.
    ws.getCell('E3').value = { formula: '16*6+5', result: 101 };
    ws.getCell('D4').value = { richText: [{ text: 'P.' }, { text: 'White' }] };
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const result = await readPackingWorkbook(buffer);
    expect(result.errors).toEqual([]);
    expect(result.rows.map((r) => `${r.referenceText} ${r.colorText} ${r.totalPieces}`)).toEqual(['3771 P.Black 101', 'A059 P.White 223', 'F06 Champagne 21', 'SLU1101 Silver 184', 'SLU177 P.Negra 60']);
    expect((await readPackingWorkbook(Buffer.from('no es un excel'))).errors).toEqual(['El archivo no es un Excel (.xlsx) válido']);
  });
});

describe('packing list codes', () => {
  it('maps the packing list names like the chips', () => {
    expect(['P.Black', 'P.Negra', 'Silver', 'P.White', 'Crudo', 'Champagne', 'Champaña', 'Brillo', 'Rojo'].map(colorChipCode)).toEqual(['C1', 'C1', 'C2', 'C3', 'C4', 'C5', 'C5', 'C6', null]);
    // The container cost Excel: Negro = NP, Blanco = BP, Mate = BM.
    expect(['Negro', 'Blanco', 'Mate', 'Blanco mate'].map(colorChipCode)).toEqual(['C1', 'C3', 'C2', null]);
    expect(referenceCandidates('SLU1101')).toEqual(['SLU1101', '1101']);
    expect(referenceCandidates('slu82')).toEqual(['SLU82', '82']);
    expect(referenceCandidates('S391')).toEqual(['S391']);
    expect(referenceCandidates('3771')).toEqual(['3771']);
  });

  it('writes the arrival as on the chip', () => {
    expect(arrivalChipCode({ year: 2026, month: 11, half: 2 })).toBe('011226');
    expect(arrivalChipCode({ year: 2027, month: 1, half: 1 })).toBe('001127');
  });
});

describe('packing list comparison', () => {
  const ref = (code: string): CatalogItem => ({ id: `r-${code}`, code, description: null });
  const fin = (code: string): CatalogItem => ({ id: `f-${code}`, code, description: null });
  const line = (rowNumber: number, reference: CatalogItem | null, finish: CatalogItem | null, packs: [number, number][]): ResolvedLine => ({
    rowNumber,
    referenceText: reference?.code ?? 'X1',
    colorText: finish?.code ?? 'Rojo',
    totalPieces: null,
    packs: packs.map(([bundles, pieces]) => ({ bundles, pieces })),
    reference,
    finish,
  });
  let n = 0;
  const bundle = (reference: CatalogItem, finish: CatalogItem, pieces: number, consecutive: number): FoundBundle => ({
    id: `b${++n}`,
    epc: `E${n}`,
    referenceId: reference.id,
    finishId: finish.id,
    reference,
    finish,
    pieces,
    consecutive,
  });

  it('says what is missing, what is extra and which consecutives were not read', () => {
    const [r3771, a059, f06, x9] = [ref('3771'), ref('A059'), ref('F06'), ref('X9')];
    const [np, bp, ch] = [fin('NP'), fin('BP'), fin('CH')];
    const lines = [line(3, r3771, np, [[3, 6], [1, 5]]), line(4, a059, bp, [[2, 60]]), line(5, f06, ch, [[1, 21]]), line(6, null, np, [[2, 10]])];
    const bundles = [
      // 3771 NP: 2 of 6 and the one of 5 read; n.º 2 missing.
      bundle(r3771, np, 6, 1),
      bundle(r3771, np, 6, 3),
      bundle(r3771, np, 5, 4),
      // A059 BP: complete.
      bundle(a059, bp, 60, 1),
      bundle(a059, bp, 60, 2),
      // Not in the packing list.
      bundle(x9, np, 8, 1),
    ];
    const result = comparePackingList(lines, bundles);
    const byCode = Object.fromEntries(result.groups.map((g) => [g.reference.code, g]));
    expect(byCode['3771']).toMatchObject({
      status: 'MISSING',
      expected: { bundles: 4, pieces: 23 },
      found: { bundles: 3, pieces: 17 },
      missing: { bundles: 1, pieces: 6, sizes: [{ pieces: 6, bundles: 1 }] },
      missingConsecutives: [2],
    });
    expect(byCode.A059.status).toBe('COMPLETE');
    expect(byCode.F06).toMatchObject({ status: 'PENDING', missingConsecutives: null });
    expect(byCode.X9).toMatchObject({ status: 'NOT_IN_LIST', extra: { bundles: 1, pieces: 8 }, rows: [] });
    expect(result.groups.map((g) => g.reference.code)).toEqual(['3771', 'A059', 'F06', 'X9']);
    expect(result.unresolved).toEqual([
      expect.objectContaining({ rowNumber: 6, reason: 'La referencia X1 no está en el catálogo', expected: expect.objectContaining({ bundles: 2, pieces: 20 }) }),
    ]);
    expect(result.totals).toEqual({
      expected: { bundles: 9, pieces: 184 },
      found: { bundles: 6, pieces: 145 },
      missing: { bundles: 4, pieces: 47 },
      extra: { bundles: 1, pieces: 8 },
    });
  });

  it('a bundle of another size is missing one size and extra in the other', () => {
    const [r, f] = [ref('T82'), fin('BM')];
    const result = comparePackingList([line(2, r, f, [[1, 8], [1, 7]])], [bundle(r, f, 8, 1), bundle(r, f, 8, 2)]);
    expect(result.groups[0]).toMatchObject({ status: 'DIFFERENT', missing: { sizes: [{ pieces: 7, bundles: 1 }] }, extra: { sizes: [{ pieces: 8, bundles: 1 }] }, missingConsecutives: null });
  });
});
