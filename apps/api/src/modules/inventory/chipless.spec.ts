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

  it('uses only B/G, separates locations, preserves SLU, and ignores nonpositive stock per row', async () => {
    const book = new ExcelJS.Workbook();
    for (const name of ['Almacén Vitral', 'BODEGA PRINCIPAL', 'ALMACEN IMPORTADO']) {
      const sheet = book.addWorksheet(name);
      sheet.getRow(3).values = [null, 'Referencia', 'Descripción', 'Existencia inicial', 'Entradas', 'Salidas', 'Stock', null, 'Referencia', 'Cantidad'];
      sheet.addRow([null, '3831 VENTANA PROYECTANTE']);
      sheet.addRow([null, 'P10B12-SLU82BM', 'Perfil', 40, 2, 3, { formula: 'D5+E5-F5', result: 39 }, null, '173NP', 900]);
      sheet.addRow([null, '173NP', 'Perfil', null, null, null, -4]);
      sheet.addRow([null, '173NP', 'Perfil', null, null, null, 0]);
      sheet.addRow([null, '173NP', 'Perfil', null, null, null, 7]);
      sheet.addRow([null, 'P10TECHO-123BR', 'Perfil', null, null, null, 2]);
      sheet.addRow([null, 'P3B1-123CR4,80', 'Perfil', null, null, null, 5]);
    }
    const file = Buffer.from(await book.xlsx.writeBuffer());
    const { rows, errors } = await readChiplessWorkbook(file);
    // The special length (4,80) is skipped; TECHO is rack 10.
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ sheetName: 'BODEGA PRINCIPAL', rowNumber: 5, aisleNumber: 10, rackNumber: 12, referenceText: 'SLU82', colorText: 'BM', quantity: 39, origin: 'CHINA', issues: [] });
    expect(rows[1].quantity).toBe(7);
    expect(rows[2]).toMatchObject({ aisleNumber: 10, rackNumber: 10, referenceText: '123', colorText: 'BR', issues: [] });
    expect(errors[0]).toContain('1 con saldo negativo');
    expect(errors[0]).toContain('1 de medidas especiales o curvas');
    const retail = await readChiplessWorkbook(file, true);
    expect(retail.rows).toHaveLength(6);
    expect(retail.rows.map((r) => r.sheetName)).not.toContain('BODEGA PRINCIPAL');
    expect(retail.rows.every((r) => r.aisleNumber === null && r.rackNumber === null && r.origin === 'CHINA')).toBe(true);
  });
});
