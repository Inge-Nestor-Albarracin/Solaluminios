import ExcelJS from 'exceljs';
import { cellValue } from '../packing-lists/packing-list-excel.js';
import { readNumber, type Cell } from '../supply/purchase-import.js';

// Stock without a chip (docs/bitacora.md#inventario-sin-chip): the Excel of what there
// is in a warehouse, by reference, color, origin and aisle. Reading it saves
// nothing; the rows are reviewed and corrected before saving.

export const MAX_CHIPLESS_ROWS = 500;

export const CHIPLESS_COLUMNS = [
  { title: 'REF', width: 14, note: 'Código de la referencia (S351, 1101, SLU1101…).' },
  { title: 'COLOR', width: 18, note: 'Código o nombre del color: NP, BP, BM, CR, CH, Negro, Blanco, Mate…' },
  { title: 'ORIGEN', width: 12, note: 'China o Nacional.' },
  { title: 'PERFILES', width: 12, note: 'Cantidad de perfiles (número entero).' },
  { title: 'PASILLO', width: 12, note: 'Número del pasillo. En blanco: el pasillo que elijas al subir el archivo.' },
] as const;

export type ChiplessField = 'reference' | 'finish' | 'origin' | 'quantity' | 'aisle' | 'rack';

export interface ChiplessIssue {
  field: ChiplessField;
  message: string;
  blocking: boolean;
  suggestion?: string;
  suggestionLabel?: string;
}

export interface ChiplessRow {
  rowNumber: number;
  sheetName?: string;
  originalCode?: string;
  rackNumber?: number | null;
  referenceText: string;
  colorText: string;
  originText: string;
  origin: 'CHINA' | 'NATIONAL' | null;
  quantity: number | null;
  // Aisle number as written; null = the default aisle chosen on screen.
  aisleNumber: number | null;
  issues: ChiplessIssue[];
}

const EMPTY: Cell = { value: null, percent: false };
const text = (cell: Cell | undefined) => (cell?.value === null || cell?.value === undefined ? '' : String(cell.value).trim());
const titleKey = (cell: Cell | undefined) =>
  text(cell)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();

export function parseChiplessRows(rows: Cell[][]): { rows: ChiplessRow[]; errors: string[] } {
  let header = -1;
  let columns: Record<'reference' | 'color' | 'quantity' | 'origin' | 'aisle', number | null> | null = null;
  for (let r = 0; r < Math.min(rows.length, 30) && !columns; r++) {
    const titles = (rows[r] ?? []).map(titleKey);
    const find = (test: (t: string) => boolean) => {
      const index = titles.findIndex((t) => t.length > 0 && test(t));
      return index >= 0 ? index : null;
    };
    const reference = find((t) => ['REF', 'REFERENCIA', 'CODIGO'].includes(t));
    const color = find((t) => ['COLOR', 'ACABADO'].includes(t));
    const quantity = find((t) => ['PERFILES', 'CANTIDAD', 'CANT', 'PCS', 'TIRAS', 'UNIDADES'].includes(t));
    if (reference === null || color === null || quantity === null) continue;
    header = r;
    columns = { reference, color, quantity, origin: find((t) => t === 'ORIGEN'), aisle: find((t) => t === 'PASILLO') };
  }
  if (!columns) return { rows: [], errors: ['No se encontró la fila de títulos: el Excel debe tener REF, COLOR y PERFILES. Descarga la plantilla y úsala.'] };

  const parsed: ChiplessRow[] = [];
  const errors: string[] = [];
  const at = (row: Cell[], column: number | null) => (column === null ? EMPTY : (row[column] ?? EMPTY));
  for (let r = header + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const referenceText = text(at(row, columns.reference)).replace(/\s+/g, '').toUpperCase();
    const colorText = text(at(row, columns.color)).replace(/\s+/g, ' ');
    const quantityCell = at(row, columns.quantity);
    if (!referenceText && !colorText && !text(quantityCell)) continue;
    if (referenceText.startsWith('TOTAL') || (!referenceText && /^TOTAL/i.test(colorText))) continue;
    if (parsed.length >= MAX_CHIPLESS_ROWS) {
      errors.push(`El archivo tiene más de ${MAX_CHIPLESS_ROWS} renglones: divídelo en varios archivos.`);
      break;
    }
    const issues: ChiplessIssue[] = [];
    const originText = text(at(row, columns.origin));
    const originKey = titleKey({ value: originText, percent: false });
    const origin = originKey.startsWith('CHIN') ? 'CHINA' : originKey.startsWith('NAC') || originKey === 'COLOMBIA' ? 'NATIONAL' : null;
    if (!originText) issues.push({ field: 'origin', message: 'Falta el origen: China o Nacional', blocking: true });
    else if (!origin) issues.push({ field: 'origin', message: `Origen «${originText}» no reconocido: escribe China o Nacional`, blocking: true });

    const read = readNumber(quantityCell);
    let quantity: number | null = null;
    if (read.value === null) issues.push({ field: 'quantity', message: 'Falta la cantidad de perfiles', blocking: true });
    else if (!Number.isInteger(read.value) || read.value < 1 || read.value > 1_000_000) {
      issues.push({ field: 'quantity', message: `Cantidad «${text(quantityCell)}» no es un número entero de perfiles`, blocking: true });
    } else quantity = read.value;

    const aisleCell = at(row, columns.aisle);
    const aisleRead = readNumber(aisleCell);
    let aisleNumber: number | null = null;
    if (aisleRead.value !== null) {
      if (!Number.isInteger(aisleRead.value) || aisleRead.value < 0) issues.push({ field: 'aisle', message: `Pasillo «${text(aisleCell)}» no es un número de pasillo`, blocking: true });
      else aisleNumber = aisleRead.value;
    }

    if (!referenceText) issues.push({ field: 'reference', message: 'Falta la referencia (REF)', blocking: true });
    if (!colorText) issues.push({ field: 'finish', message: 'Falta el color', blocking: true });
    parsed.push({ rowNumber: r + 1, referenceText, colorText, originText, origin, quantity, aisleNumber, issues });
  }
  if (parsed.length === 0 && errors.length === 0) errors.push('El Excel no tiene renglones debajo de la fila de títulos');
  return { rows: parsed, errors };
}

const warehouseName = 'BODEGAPRINCIPAL';
const TECHO_RACK = 10;
// TECHO exists only in the third level: aisles 9 to 12 (user, 17/12/2026).
const TECHO_AISLES = [9, 10, 11, 12];
// Rows read from the operative workbook before dropping those not in the
// catalog; what is saved is still capped at MAX_CHIPLESS_ROWS (service).
const MAX_WORKBOOK_ROWS = 3000;
const retailNames = ['ALMACENIMPORTADO', 'ALMACENVITRAL'];
const keyOf = (value: string) => titleKey({ value, percent: false });

// The movement tables to the right repeat REFERENCIA. Never read them.
function inventorySnapshot(sheets: ExcelJS.Worksheet[], retail: boolean) {
  const rows: ChiplessRow[] = [];
  const errors: string[] = [];
  const fail = (message: string) => ({ rows: [], errors: [message] });
  for (const sheet of sheets) {
    let header = 0;
    for (let i = 1; i <= Math.min(30, sheet.rowCount); i++) {
      const row = sheet.getRow(i);
      if (keyOf(row.getCell(2).text) === 'REFERENCIA' && keyOf(row.getCell(7).text) === 'STOCK') {
        header = i;
        break;
      }
    }
    if (!header) return fail(`En ${sheet.name} se espera REFERENCIA en B y STOCK en G.`);
    let zero = 0;
    let negative = 0;
    // Special lengths (4,80, 5,20…) and CURVO do not matter yet (user,
    // 17/12/2026): skipped, only counted.
    let special = 0;
    const start = rows.length;
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber <= header) return;
      const originalCode = String(cellValue(row.getCell(2).value) ?? '').trim();
      const description = cellValue(row.getCell(3).value);
      const stockCell = row.getCell(7);
      // ExcelJS omits a cached zero from .value but retains it in .result.
      const value = cellValue(stockCell.result ?? stockCell.value);
      if (/^TOTAL(?:ES)?(?:\s|$)/i.test(originalCode)) return;
      if (!description && value === null && !stockCell.formula && !/^(?:P\d+(?:B\d+|TECHO)-|[A-Z0-9]+(?:BM|NP|BP|CR|CH|BR)$)/i.test(originalCode)) return;
      const stock = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : null;
      if (stock !== null && stock < 0) { negative++; return; }
      if (stock === 0) { zero++; return; }
      if (rows.length > MAX_WORKBOOK_ROWS) return;
      const issues: ChiplessIssue[] = [];
      const code = originalCode.toUpperCase().replace(/\s+/g, '');
      const location = /^P(\d+)(?:B(\d+)|TECHO)-/.exec(code);
      const material = code.slice(location?.[0].length ?? 0);
      const parts = /^([A-Z0-9]+?)(BM|BP|NP|CH|CR|BR|MADERA|NOGALOSCURO|ROBLETEXT|CHL)(\d+[.,]\d+|CURVO)?$/.exec(material);
      // CURVO anywhere in the code (704CURVONP or 704NPCURVO) is a curve.
      if (parts?.[3] || material.includes('CURVO')) { special++; return; }
      // TECHO is rack 10 of its aisle, only in aisles 9 to 12 (user,
      // 17/12/2026): P11TECHO = aisle 11, rack 10.
      const techo = !!location && !location[2];
      const techoAllowed = techo && TECHO_AISLES.includes(Number(location[1]));
      const rackNumber = !retail && location ? (location[2] ? Number(location[2]) : techoAllowed ? TECHO_RACK : null) : null;
      if (!retail && rackNumber === null) {
        issues.push({ field: 'rack', blocking: true, message: techo ? 'TECHO solo existe en los pasillos 9 a 12: elige la ubicación real.' : 'Sin burro identificado: elige la ubicación real.' });
      }
      const valid = stock !== null && Number.isInteger(stock) && stock > 0 && stock <= 1_000_000;
      if (!valid) issues.push({ field: 'quantity', blocking: true, message: value === null ? 'STOCK sin resultado: recalcula y guarda en Excel.' : `STOCK inválido (${value}): corrige o quita la fila.` });
      rows.push({
        sheetName: sheet.name, rowNumber, originalCode, issues,
        referenceText: parts?.[1] ?? material, colorText: parts?.[2] ?? '',
        aisleNumber: !retail && location ? Number(location[1]) : null,
        rackNumber,
        origin: 'CHINA', originText: 'China', quantity: valid ? stock : null,
      });
    });
    if (rows.length > MAX_WORKBOOK_ROWS) return fail(`Más de ${MAX_WORKBOOK_ROWS} filas para este destino. Divide el archivo; no se cargó ninguna fila.`);
    errors.push(
      `${sheet.name}: ${rows.length - start} filas para revisar. Se omitieron ${zero} en cero, ${negative} con saldo negativo (se toman como cero) y ${special} de medidas especiales o curvas.`,
    );
  }
  return rows.length ? { rows, errors } : fail('No hay filas con STOCK distinto de cero para este destino.');
}

// Select by destination for the inventory report; keep the old template.
export async function readChiplessWorkbook(buffer: Buffer, retail = false): Promise<{ rows: ChiplessRow[]; errors: string[] }> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return { rows: [], errors: ['El archivo no es un Excel (.xlsx) válido'] };
  }
  const reports = workbook.worksheets.filter((sheet) => [warehouseName, ...retailNames].includes(keyOf(sheet.name)));
  if (reports.length) {
    const selected = reports.filter((sheet) => retail ? retailNames.includes(keyOf(sheet.name)) : keyOf(sheet.name) === warehouseName);
    if (!selected.length) return { rows: [], errors: ['No hay hojas de inventario para la ubicación elegida. Revisa si es bodega o almacén.'] };
    if (new Set(selected.map((sheet) => keyOf(sheet.name))).size !== selected.length) return { rows: [], errors: ['Hay hojas de inventario con nombres repetidos.'] };
    return inventorySnapshot(selected, retail);
  }
  let first: { rows: ChiplessRow[]; errors: string[] } | null = null;
  for (const sheet of workbook.worksheets) {
    const rows: Cell[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row, number) => {
      const cells: Cell[] = [];
      row.eachCell({ includeEmpty: true }, (cell, column) => {
        cells[column - 1] = { value: cellValue(cell.value), percent: false };
      });
      rows[number - 1] = cells;
    });
    for (let i = 0; i < rows.length; i++) rows[i] ??= [];
    const result = parseChiplessRows(rows);
    if (result.rows.length > 0) return result;
    first ??= result;
  }
  return first ?? { rows: [], errors: ['El Excel no tiene hojas'] };
}

// Template: the table, the instructions and the catalog codes.
export async function buildChiplessTemplate(catalog: { references: { code: string; description: string | null }[]; finishes: { code: string; description: string | null }[] }): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Inventario sin chip');
  sheet.columns = CHIPLESS_COLUMNS.map((column) => ({ header: column.title, width: column.width }));
  sheet.getRow(1).font = { bold: true };
  CHIPLESS_COLUMNS.forEach((column, index) => {
    sheet.getCell(1, index + 1).note = column.note;
  });
  for (let r = 2; r <= MAX_CHIPLESS_ROWS + 1; r++) {
    sheet.getCell(r, 3).dataValidation = { type: 'list', allowBlank: false, formulae: ['"China,Nacional"'] };
  }
  const help = workbook.addWorksheet('Instrucciones');
  help.getColumn(1).width = 100;
  [
    'Inventario sin chip — lo que hay en una bodega y todavía no tiene chip',
    '',
    '1. Una fila por referencia, color, origen y pasillo. No cambies los títulos de la fila 1.',
    '2. PERFILES: cantidad entera. PASILLO: el número; en blanco, el pasillo que elijas al subir (por ejemplo «Almacén», el pasillo 0).',
    '3. Se carga como inventario inicial: suma existencias. Al vender se usa primero lo que tiene chip.',
    '4. Cuando a ese material le pongan chip, regístralo marcando «viene del inventario sin chip»: pasa al paquete con chip sin sumar dos veces.',
  ].forEach((line, index) => {
    help.getCell(index + 1, 1).value = line;
    if (index === 0) help.getCell(1, 1).font = { bold: true, size: 14 };
  });
  const list = (name: string, items: { code: string; description: string | null }[]) => {
    const ws = workbook.addWorksheet(name);
    ws.columns = [
      { header: 'Código', width: 18 },
      { header: 'Descripción', width: 40 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const item of items) ws.addRow([item.code, item.description ?? '']);
  };
  list('Referencias', catalog.references);
  list('Colores', catalog.finishes);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
