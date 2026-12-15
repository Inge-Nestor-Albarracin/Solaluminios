import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildPurchaseTemplate, parsePurchaseRows, readNumber, readPurchaseWorkbook, suggest, type Cell } from './purchase-import.js';

const c = (value: string | number | null, percent = false): Cell => ({ value, percent });
const row = (...values: (string | number | null)[]) => values.map((value) => c(value));
const TITLES = row('REF', 'COLOR', 'ORIGEN', 'PERFILES', 'VALOR BRUTO SIN IVA', 'PRECIO UNITARIO SIN IVA', 'DESCUENTO %', 'IVA %');

describe('purchase Excel', () => {
  it('reads numbers as written in Colombia', () => {
    expect(readNumber(c('1.250.000')).value).toBe(1250000);
    expect(readNumber(c('$ 1.500,50')).value).toBe(1500.5);
    expect(readNumber(c('1500.5')).value).toBe(1500.5);
    expect(readNumber(c('12.000')).value).toBe(12000);
    expect(readNumber(c('19%'))).toEqual({ value: 19, percent: true });
    expect(readNumber(c(0.19, true))).toEqual({ value: 19, percent: true });
    expect(readNumber(c(''))).toEqual({ value: null, percent: false });
    expect(Number.isNaN(readNumber(c('doce')).value)).toBe(true);
    expect(Number.isNaN(readNumber(c('1,2,3')).value)).toBe(true);
  });

  it('reads the rows by their titles, anywhere in the sheet', () => {
    const result = parsePurchaseRows([
      [],
      [c(null), ...TITLES],
      [c(null), ...row('s351', 'P.Black', 'China', 120, '1.200.000', null, null, 19)],
      [c(null), ...row('A059', 'Negro', 'nacional', '40', null, '25.000,5', '5', null)],
      [c(null), ...row(null, null, null, null, null, null, null, null)],
      [c(null), ...row('TOTAL', null, null, 160, null, null, null, null)],
    ]);
    expect(result.errors).toEqual([]);
    expect(result.rows).toEqual([
      expect.objectContaining({ rowNumber: 3, referenceText: 'S351', colorText: 'P.Black', origin: 'CHINA', quantity: 120, grossAmount: '1200000', discountPercent: null, taxRatePercent: '19', issues: [] }),
      // Unit price × profiles; blank VAT stays blank (chosen on screen).
      expect.objectContaining({ rowNumber: 4, origin: 'NATIONAL', quantity: 40, grossAmount: '1000020', discountPercent: '5', taxRatePercent: null, issues: [] }),
    ]);
  });

  it('reports each problem with a suggested fix when there is one', () => {
    const result = parsePurchaseRows([
      TITLES,
      row('S351', 'Negro', 'Japón', 10, 'mil', 500, 0.19, 0.19),
      row('S352', 'Negro', null, 2.5, 1000, null, 120, 19),
      row('S353', null, null, 4, 9000, 2000, null, 19),
      row(null, 'Negro', null, 4, null, null, null, 19),
    ]);
    const [a, b, c3, d] = result.rows;
    expect(a.issues).toEqual([
      { field: 'origin', message: 'Origen «Japón» no reconocido: escribe China o Nacional', blocking: true },
      expect.objectContaining({ field: 'gross', blocking: true, suggestion: '5000' }),
      expect.objectContaining({ field: 'discount', blocking: false, suggestion: '19' }),
      expect.objectContaining({ field: 'tax', blocking: false, suggestion: '19' }),
    ]);
    expect(a.taxRatePercent).toBe('0.19');
    // 2,5 profiles and a 120 % discount.
    expect(b.issues.map((i) => [i.field, i.blocking])).toEqual([
      ['quantity', true],
      ['discount', true],
    ]);
    expect(c3.issues).toEqual([
      expect.objectContaining({ field: 'gross', blocking: false, suggestion: '8000' }),
      { field: 'finish', message: 'Falta el color', blocking: true },
    ]);
    expect(d.issues).toEqual([
      { field: 'gross', message: 'Falta el valor: llena VALOR BRUTO o PRECIO UNITARIO', blocking: true },
      { field: 'reference', message: 'Falta la referencia (REF)', blocking: true },
    ]);
  });

  it('China (container): the value carries the VAT, so a discount is refused with «0» proposed', () => {
    const { rows } = parsePurchaseRows([
      row('REF', 'COLOR', 'ORIGEN', 'PERFILES', 'VALOR BRUTO', 'PRECIO UNITARIO', 'DESCUENTO %', 'IVA %'),
      row('S351', 'NP', 'China', 10, '119.000', null, '5', null),
      row('S351', 'NP', 'China', 10, '119.000', null, null, null),
      row('S351', 'NP', 'Nacional', 10, '100.000', null, '5', 19),
    ]);
    expect(rows[0].issues).toEqual([
      { field: 'discount', message: 'La compra China (contenedor) no lleva descuento: el valor va con el IVA incluido', blocking: true, suggestion: '0', suggestionLabel: 'Quitar el descuento' },
    ]);
    expect(rows[1].issues).toEqual([]);
    expect(rows[2].issues).toEqual([]);
  });

  it('refuses a sheet without the title row', () => {
    expect(parsePurchaseRows([row('a', 'b')]).errors[0]).toMatch(/No se encontró la fila de títulos/);
  });

  it('suggests the closest catalog entries', () => {
    const options = [
      { id: '1', code: 'S351', description: 'Riel superior' },
      { id: '2', code: 'S352', description: 'Riel inferior' },
      { id: '3', code: '1101', description: null },
      { id: '4', code: 'NP', description: 'Negro pintura' },
      { id: '5', code: 'NM', description: 'Negro mate' },
    ];
    expect(suggest('S-351', options).best?.id).toBe('1');
    expect(suggest('SLU1101', options).best?.id).toBe('3');
    // Two equally close: offered, none proposed.
    const negro = suggest('Negro', options);
    expect(negro.options.map((o) => o.id)).toEqual(expect.arrayContaining(['4', '5']));
    expect(negro.best).toBeNull();
    expect(suggest('Negro pinturaa', options).best?.id).toBe('4');
    expect(suggest('ZZZZZZ', options).options).toEqual([]);
  });

  it('the template reads back as an empty purchase and lists the catalog', async () => {
    const buffer = await buildPurchaseTemplate({
      references: [{ code: 'S351', description: 'Riel', family: 'Corrediza' }],
      finishes: [{ code: 'NP', description: 'Negro pintura', epcCode: 'C1' }],
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((s) => s.name)).toEqual(['Compra', 'Instrucciones', 'Referencias', 'Colores']);
    expect(workbook.getWorksheet('Compra')!.getRow(1).values).toEqual([
      undefined,
      'REF',
      'COLOR',
      'ORIGEN',
      'PERFILES',
      'VALOR BRUTO',
      'PRECIO UNITARIO',
      'DESCUENTO %',
      'IVA %',
    ]);
    expect(workbook.getWorksheet('Referencias')!.getRow(2).values).toEqual([undefined, 'S351', 'Riel', 'Corrediza']);
    // Filled in and read back.
    const sheet = workbook.getWorksheet('Compra')!;
    sheet.getRow(2).values = ['S351', 'NP', 'China', 10, 100000, null, null, 19];
    const read = await readPurchaseWorkbook(Buffer.from(await workbook.xlsx.writeBuffer()));
    expect(read.errors).toEqual([]);
    expect(read.rows).toEqual([expect.objectContaining({ rowNumber: 2, referenceText: 'S351', colorText: 'NP', origin: 'CHINA', quantity: 10, grossAmount: '100000', taxRatePercent: '19' })]);
  });

  it('refuses a file that is not an Excel', async () => {
    expect((await readPurchaseWorkbook(Buffer.from('hola'))).errors).toEqual(['El archivo no es un Excel (.xlsx) válido']);
  });
});
