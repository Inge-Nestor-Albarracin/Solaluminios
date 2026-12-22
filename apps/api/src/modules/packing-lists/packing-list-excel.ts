import ExcelJS from 'exceljs';

// Reads the packing list Excel of a container (docs/bitacora.md#packing-list). The
// sheet has a title row with REF, DESCRIPCIÓN (the color), CANT TOTAL and one
// or more PAQ*UNID columns; each PAQ*UNID cell says «bundles*profiles»
// (16*6 = 16 bundles of 6 profiles). Columns are found by their titles, not
// by their position, so a sheet with the table moved still reads.

export interface PackingPack {
  bundles: number;
  pieces: number;
}

export interface PackingRow {
  rowNumber: number;
  referenceText: string;
  colorText: string;
  totalPieces: number | null;
  packs: PackingPack[];
}

export interface PackingParseResult {
  rows: PackingRow[];
  // Rows that cannot be read: the upload is refused while there are any.
  errors: string[];
  // Readable rows that look wrong (CANT TOTAL differs from the bundles).
  warnings: string[];
}

export const MAX_PACKING_ROWS = 2000;
const MAX_REPORTED = 15;

type Cell = string | number | null;

// The visible text of an ExcelJS value (formula results, rich text, links).
export function cellValue(value: ExcelJS.CellValue): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' || typeof value === 'string') return value;
  if (typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('result' in value) return cellValue(value.result as ExcelJS.CellValue);
    if ('richText' in value) return value.richText.map((part) => part.text).join('');
    if ('text' in value) return cellValue(value.text as ExcelJS.CellValue);
  }
  return null;
}

const text = (cell: Cell | undefined) => (cell === null || cell === undefined ? '' : String(cell).trim());
// Titles compared without accents, spaces or case: «DESCRIPCIÓN» = «descripcion».
const title = (cell: Cell | undefined) =>
  text(cell)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, '')
    .toUpperCase();

interface Columns {
  header: number;
  reference: number;
  color: number;
  total: number | null;
  packs: number[];
}

function findColumns(rows: Cell[][]): Columns | null {
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const titles = rows[r].map(title);
    const reference = titles.findIndex((t) => t === 'REF' || t === 'REFERENCIA' || t === 'ITEMNO' || t === 'ITEMNO.');
    const color = titles.findIndex((t) => t.startsWith('DESCRIP') || t === 'COLOR' || t === 'SURFACE' || t === 'ACABADO');
    const packs = titles.map((t, i) => (t.startsWith('PAQ') ? i : -1)).filter((i) => i >= 0);
    if (reference >= 0 && color >= 0 && packs.length > 0) {
      const total = titles.findIndex((t) => t.startsWith('CANT') || t === 'TOTAL');
      return { header: r, reference, color, total: total >= 0 ? total : null, packs };
    }
  }
  return null;
}

const PACK = /^(\d{1,4})\s*[*xX×]\s*(\d{1,4})$/;

// Rows of the first sheet (as cell values) into packing list rows.
export function parsePackingRows(rows: Cell[][]): PackingParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const columns = findColumns(rows);
  if (!columns) {
    return {
      rows: [],
      errors: ['No se encontró la fila de títulos del packing list: debe tener REF, DESCRIPCIÓN y al menos una columna PAQ*UNID'],
      warnings,
    };
  }
  const parsed: PackingRow[] = [];
  for (let r = columns.header + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const rowNumber = r + 1;
    const referenceText = text(row[columns.reference]).replace(/\s+/g, '').toUpperCase();
    const colorText = text(row[columns.color]).replace(/\s+/g, ' ');
    const packCells = columns.packs.map((c) => text(row[c])).filter(Boolean);
    const totalCell = columns.total === null ? '' : text(row[columns.total]);
    if (!referenceText && !colorText && packCells.length === 0) continue;
    // A closing «TOTAL» row is not a profile.
    if (referenceText.startsWith('TOTAL') || (!referenceText && /^TOTAL/i.test(colorText))) continue;
    if (!referenceText) {
      errors.push(`Fila ${rowNumber}: falta la referencia (REF)`);
      continue;
    }
    if (!colorText) {
      errors.push(`Fila ${rowNumber} (${referenceText}): falta el color (DESCRIPCIÓN)`);
      continue;
    }
    const packs: PackingPack[] = [];
    let bad = false;
    for (const cell of packCells) {
      const match = PACK.exec(cell);
      if (!match || Number(match[1]) < 1 || Number(match[2]) < 1) {
        errors.push(`Fila ${rowNumber} (${referenceText} ${colorText}): «${cell}» no tiene la forma paquetes*perfiles, por ejemplo 16*6`);
        bad = true;
        continue;
      }
      packs.push({ bundles: Number(match[1]), pieces: Number(match[2]) });
    }
    if (bad) continue;
    if (packs.length === 0) {
      errors.push(`Fila ${rowNumber} (${referenceText} ${colorText}): no tiene paquetes en las columnas PAQ*UNID`);
      continue;
    }
    let totalPieces: number | null = null;
    if (totalCell) {
      const value = Number(totalCell.replace(/[.,\s]/g, ''));
      if (Number.isInteger(value) && value >= 0) totalPieces = value;
      else warnings.push(`Fila ${rowNumber} (${referenceText} ${colorText}): la cantidad total «${totalCell}» no es un número`);
    }
    const sum = packs.reduce((acc, p) => acc + p.bundles * p.pieces, 0);
    if (totalPieces !== null && totalPieces !== sum) {
      warnings.push(`Fila ${rowNumber} (${referenceText} ${colorText}): la cantidad total dice ${totalPieces} perfiles y los paquetes suman ${sum}; se compara con los paquetes`);
    }
    parsed.push({ rowNumber, referenceText, colorText, totalPieces, packs });
    if (parsed.length > MAX_PACKING_ROWS) {
      return { rows: [], errors: [`El packing list tiene más de ${MAX_PACKING_ROWS} filas`], warnings };
    }
  }
  if (parsed.length === 0 && errors.length === 0) errors.push('El packing list no tiene filas con referencias');
  const more = (list: string[]) => (list.length > MAX_REPORTED ? [...list.slice(0, MAX_REPORTED), `… y ${list.length - MAX_REPORTED} más`] : list);
  return { rows: parsed, errors: more(errors), warnings: more(warnings) };
}

// The first sheet that has a packing list table.
export async function readPackingWorkbook(buffer: Buffer): Promise<PackingParseResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return { rows: [], errors: ['El archivo no es un Excel (.xlsx) válido'], warnings: [] };
  }
  let first: PackingParseResult | null = null;
  for (const sheet of workbook.worksheets) {
    const rows: Cell[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row, number) => {
      const cells: Cell[] = [];
      row.eachCell({ includeEmpty: true }, (cell, column) => {
        cells[column - 1] = cellValue(cell.value);
      });
      rows[number - 1] = cells;
    });
    for (let i = 0; i < rows.length; i++) rows[i] ??= [];
    const result = parsePackingRows(rows);
    if (result.rows.length > 0) return result;
    first ??= result;
  }
  return first ?? { rows: [], errors: ['El Excel no tiene hojas'], warnings: [] };
}
