import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { Cell } from '../supply/purchase-import.js';
import { buildChiplessTemplate, parseChiplessRows, readChiplessWorkbook } from './chipless.js';

const row = (...values: (string | number | null)[]): Cell[] => values.map((value) => ({ value, percent: false }));

describe('stock without chip: the Excel', () => {
  it('reads REF, COLOR, ORIGEN, PERFILES and PASILLO, and says what is wrong', () => {
    const { rows, errors } = parseChiplessRows([
      row('REF', 'COLOR', 'ORIGEN', 'PERFILES', 'PASILLO'),
      row('s351', 'Negro', 'China', 30, 3),
      row('1101', 'BP', 'nacional', '12', null),
      row('A009', 'BM', 'Japón', 2.5, 'x'),
      row(null, null, null, null, null),
      row('TOTAL', null, null, 42, null),
    ]);
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ referenceText: 'S351', colorText: 'Negro', origin: 'CHINA', quantity: 30, aisleNumber: 3, issues: [] });
    expect(rows[1]).toMatchObject({ origin: 'NATIONAL', quantity: 12, aisleNumber: null, issues: [] });
    expect(rows[2].issues.map((i) => i.field)).toEqual(['origin', 'quantity', 'aisle']);
  });

  it('refuses a sheet without its titles, and reads its own template', async () => {
    expect(parseChiplessRows([row('a', 'b')]).errors[0]).toMatch(/No se encontró la fila de títulos/);
    const template = await buildChiplessTemplate({ references: [{ code: 'S351', description: 'Riel' }], finishes: [{ code: 'NP', description: 'Negro pintura' }] });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(template as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((s) => s.name)).toEqual(['Inventario sin chip', 'Instrucciones', 'Referencias', 'Colores']);
    workbook.getWorksheet('Inventario sin chip')!.getRow(2).values = ['S351', 'NP', 'China', 8, 0];
    const read = await readChiplessWorkbook(Buffer.from(await workbook.xlsx.writeBuffer()));
    expect(read.rows).toEqual([expect.objectContaining({ referenceText: 'S351', colorText: 'NP', origin: 'CHINA', quantity: 8, aisleNumber: 0 })]);
  });
});
