import ExcelJS from 'exceljs';
import { cellValue } from '../packing-lists/packing-list-excel.js';

// Purchase lines from an Excel (docs/bitacora.md#compras-y-precios-de-venta). The administrator
// downloads the template, fills one row per reference and color as on the
// supplier's invoice and uploads it. Reading never saves anything: the rows
// come back with what was recognised and the problems found, each with a
// suggested fix when there is one; the draft is saved afterwards through the
// usual purchase endpoint, with its validations.
//
// Columns are found by their titles (accents, spaces, «%» and case ignored),
// so the table may start anywhere and a supplier's own sheet with these
// titles also reads.

export const MAX_IMPORT_ROWS = 300;

export const TEMPLATE_COLUMNS = [
  { title: 'REF', width: 14, note: 'Código de la referencia, como en el catálogo o en el packing list (S351, SLU1101…).' },
  { title: 'COLOR', width: 22, note: 'Acabado: código o nombre del catálogo, o el color del packing list (P.Black…).' },
  { title: 'ORIGEN', width: 12, note: 'China o Nacional. En blanco: el origen que elijas al subir el archivo.' },
  { title: 'PERFILES', width: 12, note: 'Cantidad de perfiles del renglón (número entero).' },
  { title: 'VALOR BRUTO', width: 18, note: 'Total del renglón. China (contenedor): CON el IVA incluido. Nacional: sin IVA y antes del descuento. O llena PRECIO UNITARIO.' },
  { title: 'PRECIO UNITARIO', width: 18, note: 'Precio de un perfil (China: con IVA incluido; Nacional: sin IVA). Se usa si no hay VALOR BRUTO.' },
  { title: 'DESCUENTO %', width: 14, note: 'Solo Nacional, sobre el valor bruto. En blanco: 0. China no lleva descuento.' },
  { title: 'IVA %', width: 10, note: 'Solo Nacional, sobre la base descontada. En blanco: el IVA que elijas al subir. China: el IVA ya va en el valor.' },
] as const;

export type ImportField = 'reference' | 'finish' | 'origin' | 'quantity' | 'gross' | 'discount' | 'tax' | 'publicPrice';

export interface ImportIssue {
  field: ImportField;
  message: string;
  // false: a warning (the row can be saved as it is).
  blocking: boolean;
  // Proposed value for the field (an id for reference / finish).
  suggestion?: string;
  suggestionLabel?: string;
}

export interface ImportRow {
  rowNumber: number;
  referenceText: string;
  colorText: string;
  originText: string;
  origin: 'CHINA' | 'NATIONAL' | null;
  quantity: number | null;
  // Plain decimals («1250000.5»); null when empty or unreadable.
  grossAmount: string | null;
  discountPercent: string | null;
  taxRatePercent: string | null;
  // Cost Excel of a container (docs/bitacora.md#compra-de-contenedor): public price with
  // sales VAT rounded to the peso, and the price used today («ACTUAL»).
  publicPrice: string | null;
  currentPrice: string | null;
  issues: ImportIssue[];
}

export interface ImportParseResult {
  rows: ImportRow[];
  // The file cannot be used (no title row, not an Excel…).
  errors: string[];
  // It has a public price column: the cost Excel of a container.
  container?: boolean;
  // Name of the sheet read (the container Excel names it after the invoice).
  sheetName?: string | null;
}

export interface Cell {
  value: string | number | null;
  // The cell is formatted as a percentage (0.19 shown as 19 %).
  percent: boolean;
}

const EMPTY: Cell = { value: null, percent: false };

const text = (cell: Cell | undefined) => (cell?.value === null || cell?.value === undefined ? '' : String(cell.value).trim());

// «DESCUENTO %» → DESCUENTO, «Valor bruto sin IVA» → VALORBRUTOSINIVA.
const titleKey = (cell: Cell | undefined) =>
  text(cell)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();

interface Columns {
  header: number;
  reference: number;
  color: number;
  origin: number | null;
  quantity: number;
  gross: number | null;
  unit: number | null;
  discount: number | null;
  tax: number | null;
  publicPrice: number | null;
  currentPrice: number | null;
}

function findColumns(rows: Cell[][]): Columns | null {
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const titles = (rows[r] ?? []).map(titleKey);
    const find = (test: (t: string) => boolean) => {
      const index = titles.findIndex((t) => t.length > 0 && test(t));
      return index >= 0 ? index : null;
    };
    const reference = find((t) => ['REF', 'REFERENCIA', 'ITEMNO', 'CODIGO'].includes(t));
    const color = find((t) => ['COLOR', 'ACABADO', 'SURFACE'].includes(t) || t.startsWith('DESCRIP'));
    const quantity = find((t) => ['PERFILES', 'CANTIDAD', 'CANT', 'CANTTOTAL', 'CANTIDADPERFILES', 'QTY', 'PCS', 'PIEZAS', 'TIRAS'].includes(t));
    // The container cost Excel: «PRECIO CHINA X TIRA» is the cost of one
    // profile in pesos with everything (and VAT) included.
    const unit = find(
      (t) => t.startsWith('PRECIOUNIT') || t.startsWith('VALORUNIT') || t.startsWith('COSTOUNIT') || t.startsWith('PRECIOCHINAXTIRA') || t.startsWith('COSTOXTIRA') || t.startsWith('COSTOPORTIRA'),
    );
    const gross = find((t) => t.startsWith('VALORBRUTO') || t === 'VALORTOTAL' || t === 'SUBTOTAL' || t === 'TOTALSINIVA' || t === 'TOTALCONIVA' || t.startsWith('VALORCONIVA'));
    if (reference === null || color === null || quantity === null || (gross === null && unit === null)) continue;
    return {
      header: r,
      reference,
      color,
      quantity,
      gross,
      unit,
      origin: find((t) => t === 'ORIGEN'),
      discount: find((t) => t.startsWith('DESCUENTO') || t === 'DCTO' || t === 'DTO'),
      tax: find((t) => t.startsWith('IVA')),
      publicPrice: find((t) => t === 'SOLUALUMINIOSPUBLICO' || t === 'PUBLICO' || t.startsWith('PRECIOPUBLICO') || t.startsWith('PRECIOALPUBLICO')),
      currentPrice: find((t) => t === 'ACTUAL' || t === 'PRECIOACTUAL'),
    };
  }
  return null;
}

// Up to 6 decimals, never in exponent notation.
const decimalText = (value: number) => value.toFixed(6).replace(/\.?0+$/, '');

// A number as written in Colombia (same rule as the web's parseMoney):
// with a comma, the comma is the decimal mark and dots group thousands;
// without one, dots in groups of three are thousands («1.250.000») and any
// other single dot is a decimal mark. «$», «COP» and spaces are ignored.
// Returns null when empty, NaN when unreadable.
export function readNumber(cell: Cell): { value: number | null; percent: boolean } {
  if (cell.value === null || cell.value === '') return { value: null, percent: false };
  if (typeof cell.value === 'number') {
    if (!Number.isFinite(cell.value)) return { value: Number.NaN, percent: false };
    return { value: cell.percent ? cell.value * 100 : cell.value, percent: cell.percent };
  }
  let raw = cell.value.trim().replace(/\$|COP/gi, '').replace(/\s+/g, '');
  if (raw === '' || raw === '-') return { value: null, percent: false };
  const percent = raw.endsWith('%');
  if (percent) raw = raw.slice(0, -1);
  let plain: string;
  if (raw.includes(',')) {
    const [whole, decimals, ...rest] = raw.split(',');
    if (rest.length > 0 || !/^(\d{1,3}(\.\d{3})*|\d+)$/.test(whole) || (decimals !== undefined && !/^\d*$/.test(decimals))) return { value: Number.NaN, percent };
    plain = `${whole.replace(/\./g, '')}${decimals ? `.${decimals}` : ''}`;
  } else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) {
    plain = raw.replace(/\./g, '');
  } else if (/^\d+(\.\d+)?$/.test(raw)) {
    plain = raw;
  } else {
    return { value: Number.NaN, percent };
  }
  return { value: Number(plain), percent };
}

// Rows of one sheet (cells with their percent format) into purchase rows.
export function parsePurchaseRows(rows: Cell[][]): ImportParseResult {
  const columns = findColumns(rows);
  if (!columns) {
    return {
      rows: [],
      errors: ['No se encontró la fila de títulos: el Excel debe tener REF, COLOR, PERFILES y VALOR BRUTO o PRECIO UNITARIO. Descarga la plantilla y úsala.'],
    };
  }
  const parsed: ImportRow[] = [];
  const errors: string[] = [];
  const at = (row: Cell[], column: number | null) => (column === null ? EMPTY : (row[column] ?? EMPTY));
  for (let r = columns.header + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const referenceText = text(at(row, columns.reference)).replace(/\s+/g, '').toUpperCase();
    const colorText = text(at(row, columns.color)).replace(/\s+/g, ' ');
    const quantityCell = at(row, columns.quantity);
    const grossCell = at(row, columns.gross);
    const unitCell = at(row, columns.unit);
    if (!referenceText && !colorText && !text(quantityCell) && !text(grossCell) && !text(unitCell)) continue;
    // A closing «TOTAL» row is not a line.
    if (referenceText.startsWith('TOTAL') || (!referenceText && /^TOTAL/i.test(colorText))) continue;
    if (parsed.length >= MAX_IMPORT_ROWS) {
      errors.push(`El archivo tiene más de ${MAX_IMPORT_ROWS} renglones: una compra admite hasta ${MAX_IMPORT_ROWS}. Divídelo en varias compras.`);
      break;
    }
    const issues: ImportIssue[] = [];
    const originText = text(at(row, columns.origin));

    // Origin: China / Nacional (blank: the default chosen on screen).
    const originKey = titleKey({ value: originText, percent: false });
    const origin = originKey.startsWith('CHIN') ? 'CHINA' : originKey.startsWith('NAC') || originKey === 'COLOMBIA' ? 'NATIONAL' : null;
    if (originText && !origin) issues.push({ field: 'origin', message: `Origen «${originText}» no reconocido: escribe China o Nacional`, blocking: true });

    // Profiles: a whole number, at least 1.
    const quantityRead = readNumber(quantityCell);
    let quantity: number | null = null;
    if (quantityRead.value === null) {
      issues.push({ field: 'quantity', message: 'Falta la cantidad de perfiles', blocking: true });
    } else if (!Number.isInteger(quantityRead.value) || quantityRead.value < 1 || quantityRead.value > 1_000_000) {
      issues.push({ field: 'quantity', message: `Cantidad «${text(quantityCell)}» no es un número entero de perfiles`, blocking: true });
    } else {
      quantity = quantityRead.value;
    }

    // Value: the line's gross amount, or the unit price × profiles.
    const grossRead = readNumber(grossCell);
    const unitRead = readNumber(unitCell);
    let grossAmount: string | null = null;
    const unitTotal = unitRead.value !== null && !Number.isNaN(unitRead.value) && quantity !== null ? Math.round(unitRead.value * quantity * 100) / 100 : null;
    if (grossRead.value !== null && !Number.isNaN(grossRead.value) && grossRead.value >= 0) {
      grossAmount = decimalText(grossRead.value);
      if (unitTotal !== null && Math.abs(unitTotal - grossRead.value) > 1) {
        issues.push({
          field: 'gross',
          message: `El valor bruto (${grossAmount}) no coincide con precio unitario × perfiles (${decimalText(unitTotal)})`,
          blocking: false,
          suggestion: decimalText(unitTotal),
          suggestionLabel: `Usar ${decimalText(unitTotal)}`,
        });
      }
    } else if (grossRead.value !== null) {
      issues.push({ field: 'gross', message: `Valor bruto «${text(grossCell)}» no es un número`, blocking: true, ...(unitTotal !== null ? { suggestion: decimalText(unitTotal), suggestionLabel: `Usar precio unitario × perfiles: ${decimalText(unitTotal)}` } : {}) });
    } else if (unitTotal !== null && unitTotal >= 0) {
      grossAmount = decimalText(unitTotal);
    } else if (unitRead.value !== null) {
      issues.push({ field: 'gross', message: `Precio unitario «${text(unitCell)}» no es un número`, blocking: true });
    } else {
      issues.push({ field: 'gross', message: 'Falta el valor: llena VALOR BRUTO o PRECIO UNITARIO', blocking: true });
    }
    if (grossAmount !== null && Number(grossAmount) === 0) issues.push({ field: 'gross', message: 'El valor bruto es 0: el costo por perfil quedaría en 0', blocking: true });

    // Percentages: 0–100. A value below 1 without «%» is probably a fraction
    // (0,19 for 19 %): suggested, never changed on its own.
    const percentOf = (cell: Cell, field: 'discount' | 'tax', label: string): string | null => {
      const read = readNumber(cell);
      if (read.value === null) return null;
      if (Number.isNaN(read.value) || read.value < 0 || read.value > 100) {
        issues.push({ field, message: `${label} «${text(cell)}» debe ser un porcentaje entre 0 y 100`, blocking: true });
        return null;
      }
      const value = decimalText(Math.round(read.value * 10000) / 10000);
      if (!read.percent && read.value > 0 && read.value < 1) {
        const scaled = decimalText(Math.round(read.value * 100 * 10000) / 10000);
        issues.push({ field, message: `${label} ${value} %: ¿querías decir ${scaled} %?`, blocking: false, suggestion: scaled, suggestionLabel: `Cambiar a ${scaled} %` });
      }
      return value;
    };
    const discountPercent = percentOf(at(row, columns.discount), 'discount', 'Descuento');
    const taxRatePercent = percentOf(at(row, columns.tax), 'tax', 'IVA');
    // China (container): the value carries the VAT and there is no discount.
    if (origin === 'CHINA' && discountPercent !== null && Number(discountPercent) > 0) {
      issues.push({ field: 'discount', message: 'La compra China (contenedor) no lleva descuento: el valor va con el IVA incluido', blocking: true, suggestion: '0', suggestionLabel: 'Quitar el descuento' });
    }

    // Container: public price with VAT, rounded to the peso (user decision,
    // 16/12/2026); the current price only to compare.
    let publicPrice: string | null = null;
    if (columns.publicPrice !== null) {
      const cell = at(row, columns.publicPrice);
      const read = readNumber(cell);
      if (read.value === null) issues.push({ field: 'publicPrice', message: 'Falta el precio público con IVA', blocking: true });
      else if (Number.isNaN(read.value) || Math.round(read.value) < 1) issues.push({ field: 'publicPrice', message: `Precio público «${text(cell)}» no es un valor mayor que cero`, blocking: true });
      else publicPrice = String(Math.round(read.value));
    }
    const current = columns.currentPrice === null ? { value: null } : readNumber(at(row, columns.currentPrice));
    const currentPrice = current.value === null || Number.isNaN(current.value) ? null : decimalText(Math.round(current.value * 100) / 100);

    if (!referenceText) issues.push({ field: 'reference', message: 'Falta la referencia (REF)', blocking: true });
    if (!colorText) issues.push({ field: 'finish', message: 'Falta el color', blocking: true });

    parsed.push({ rowNumber: r + 1, referenceText, colorText, originText, origin, quantity, grossAmount, discountPercent, taxRatePercent, publicPrice, currentPrice, issues });
  }
  if (parsed.length === 0 && errors.length === 0) errors.push('El Excel no tiene renglones debajo de la fila de títulos');
  return { rows: parsed, errors, container: columns.publicPrice !== null };
}

// The first sheet that has the purchase table.
export async function readPurchaseWorkbook(buffer: Buffer): Promise<ImportParseResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return { rows: [], errors: ['El archivo no es un Excel (.xlsx) válido'] };
  }
  let first: ImportParseResult | null = null;
  for (const sheet of workbook.worksheets) {
    const rows: Cell[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row, number) => {
      const cells: Cell[] = [];
      row.eachCell({ includeEmpty: true }, (cell, column) => {
        cells[column - 1] = { value: cellValue(cell.value), percent: typeof cell.numFmt === 'string' && cell.numFmt.includes('%') };
      });
      rows[number - 1] = cells;
    });
    for (let i = 0; i < rows.length; i++) rows[i] ??= [];
    const result = { ...parsePurchaseRows(rows), sheetName: sheet.name };
    if (result.rows.length > 0) return result;
    first ??= result;
  }
  return first ?? { rows: [], errors: ['El Excel no tiene hojas'] };
}

// --- Suggestions -------------------------------------------------------------

export interface CatalogOption {
  id: string;
  code: string;
  description: string | null;
}

export const looseKey = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();

function distance(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j];
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1));
      diagonal = above;
    }
  }
  return previous[b.length];
}

// How close a catalog entry is to what was written: 0 = the same letters and
// digits («S-351» and S351), 1 = one contains the other, 2+ = a few typing
// differences. null = not similar.
function closeness(written: string, candidate: string): number | null {
  if (!written || !candidate) return null;
  if (written === candidate) return 0;
  const shorter = Math.min(written.length, candidate.length);
  if (shorter >= 3 && (candidate.includes(written) || written.includes(candidate))) return 1;
  const allowed = Math.max(1, Math.floor(Math.max(written.length, candidate.length) / 4));
  const d = distance(written, candidate);
  return d <= allowed ? 1 + d : null;
}

// The catalog entries most like `written` (by code and by description),
// best first, and the one to propose: the best when it is clearly better
// than the next.
export function suggest(written: string, options: CatalogOption[], limit = 6): { options: CatalogOption[]; best: CatalogOption | null } {
  const keys = [looseKey(written)];
  // Packing list codes: SLU1101 is the 1101 of the catalog.
  if (/^SLU\d/.test(keys[0])) keys.push(keys[0].slice(3));
  const scored: { option: CatalogOption; score: number }[] = [];
  for (const option of options) {
    let best: number | null = null;
    for (const key of keys) {
      for (const candidate of [option.code, option.description ?? '']) {
        const score = closeness(key, looseKey(candidate));
        if (score !== null && (best === null || score < best)) best = score;
      }
    }
    if (best !== null) scored.push({ option, score: best });
  }
  scored.sort((a, b) => a.score - b.score || a.option.code.localeCompare(b.option.code));
  const top = scored.slice(0, limit);
  const clear = top.length > 0 && (top.length === 1 || top[0].score < top[1].score);
  return { options: top.map((s) => s.option), best: clear ? top[0].option : null };
}

// --- Template ----------------------------------------------------------------

export interface TemplateCatalog {
  references: { code: string; description: string | null; family: string | null }[];
  finishes: { code: string; description: string | null; epcCode: string | null }[];
}

// The template to fill before uploading: the purchase table (with the
// origin as a list), the instructions and the catalog to copy codes from.
export async function buildPurchaseTemplate(catalog: TemplateCatalog): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Solualuminios · Inventario';
  const header = (sheet: ExcelJS.Worksheet) => {
    const row = sheet.getRow(1);
    row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B194F' } };
    row.alignment = { vertical: 'middle', wrapText: true };
    row.height = 30;
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
  };

  const purchase = workbook.addWorksheet('Compra');
  purchase.columns = TEMPLATE_COLUMNS.map((column) => ({ header: column.title, width: column.width }));
  header(purchase);
  TEMPLATE_COLUMNS.forEach((column, index) => {
    purchase.getCell(1, index + 1).note = column.note;
  });
  for (let r = 2; r <= MAX_IMPORT_ROWS + 1; r++) {
    purchase.getCell(r, 3).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ['"China,Nacional"'],
      showErrorMessage: true,
      errorTitle: 'Origen',
      error: 'Escribe China o Nacional (o déjalo en blanco).',
    };
    purchase.getCell(r, 4).numFmt = '0';
    purchase.getCell(r, 5).numFmt = '#,##0.00';
    purchase.getCell(r, 6).numFmt = '#,##0.00';
    purchase.getCell(r, 7).numFmt = '0.##';
    purchase.getCell(r, 8).numFmt = '0.##';
  }

  const help = workbook.addWorksheet('Instrucciones');
  help.getColumn(1).width = 110;
  const lines = [
    'Compra desde Excel — cómo llenar la hoja «Compra»',
    '',
    '1. Una fila por referencia y color, como en la factura del proveedor. No cambies los títulos de la fila 1.',
    '2. REF y COLOR: copia los códigos de las hojas «Referencias» y «Colores», o escríbelos como en el packing list.',
    '3. PERFILES: cantidad entera de perfiles del renglón.',
    '4. Valor: llena VALOR BRUTO (total del renglón) o PRECIO UNITARIO (un perfil). No hace falta llenar los dos.',
    '   China (contenedor): el valor CON el IVA ya incluido, sin descuento; DESCUENTO % e IVA % se dejan en blanco.',
    '   Nacional: el valor SIN IVA, como en la factura.',
    '5. Solo Nacional: DESCUENTO % sobre el valor bruto (en blanco = 0) e IVA % sobre la base ya descontada (en blanco = el IVA que elijas al subir).',
    '6. ORIGEN: China o Nacional (en blanco = el origen que elijas al subir).',
    `7. Hasta ${MAX_IMPORT_ROWS} renglones por compra.`,
    '',
    'Al subirlo, la aplicación muestra lo que reconoció y propone correcciones para lo que no. Nada se guarda hasta que guardes el borrador,',
    'y la compra sigue en borrador hasta que la confirmes. Costo por perfil: China = valor con IVA ÷ perfiles; Nacional = (valor bruto − descuento + IVA) ÷ perfiles.',
  ];
  lines.forEach((line, index) => {
    const cell = help.getCell(index + 1, 1);
    cell.value = line;
    if (index === 0) cell.font = { bold: true, size: 14 };
  });

  const references = workbook.addWorksheet('Referencias');
  references.columns = [
    { header: 'REF', width: 14 },
    { header: 'Descripción', width: 40 },
    { header: 'Familia', width: 24 },
  ];
  header(references);
  for (const reference of catalog.references) references.addRow([reference.code, reference.description ?? '', reference.family ?? '']);

  const finishes = workbook.addWorksheet('Colores');
  finishes.columns = [
    { header: 'COLOR (código)', width: 18 },
    { header: 'Nombre', width: 30 },
    { header: 'Código del chip', width: 16 },
  ];
  header(finishes);
  for (const finish of catalog.finishes) finishes.addRow([finish.code, finish.description ?? '', finish.epcCode ?? '']);

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
