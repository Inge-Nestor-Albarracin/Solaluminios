import ExcelJS from 'exceljs';
import { cellValue } from '../packing-lists/packing-list-excel.js';
import { readNumber, type Cell } from '../supply/purchase-import.js';

// Accessories without a chip (docs/bitacora.md#accesorios-sin-chip, user, 17/12/2026):
// until the baskets exist, an Excel loads, per accessory, its supplier, the
// units there are (optional colour), the cost per unit WITHOUT VAT (valor
// bruto) and the public sale price per unit WITH VAT (valor neto). Reading it
// saves nothing.

export const MAX_ACCESSORY_ROWS = 1000;

export const ACCESSORY_COLUMNS = [
  { title: 'REFERENCIA', width: 44, note: 'Descripción del accesorio como está en el catálogo (hoja Accesorios). También sirve el código interno (ACC-061) o el del proveedor.' },
  { title: 'PROVEEDOR', width: 22, note: 'Nombre del proveedor. Si no existe, se crea como proveedor nacional al guardar.' },
  { title: 'CANTIDAD', width: 12, note: 'Unidades que hay hoy (entero). En blanco o 0: solo se cargan el costo y el precio.' },
  { title: 'COLOR', width: 12, note: 'Opcional: color de esas unidades (BM, BP, NP, CR, BR, CH). En blanco: el color que elijas al subir.' },
  { title: 'VALOR BRUTO', width: 14, note: 'Costo de compra por unidad, sin IVA.' },
  { title: 'VALOR NETO', width: 14, note: 'Precio de venta al público por unidad, con IVA del 19 %.' },
] as const;

export type AccessoryField = 'reference' | 'supplier' | 'quantity' | 'finish' | 'cost' | 'price';

export interface AccessoryIssue {
  field: AccessoryField;
  message: string;
  blocking: boolean;
  suggestion?: string;
  suggestionLabel?: string;
  // Not in the catalog: the description to create it with when saving.
  create?: string;
}

export interface AccessoryRow {
  rowNumber: number;
  referenceText: string;
  supplierText: string;
  colorText: string;
  quantity: number;
  // Whole pesos or with cents, as written; null when missing or unreadable.
  cost: string | null;
  publicPrice: string | null;
  issues: AccessoryIssue[];
}

const EMPTY: Cell = { value: null, percent: false };
const text = (cell: Cell | undefined) => (cell?.value === null || cell?.value === undefined ? '' : String(cell.value).trim());

// Letters and digits only, without accents, upper case: «Manija Austin» and
// «MANIJA  AUSTIN» are the same key.
export const looseText = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();

// Side of an accessory that has a right and a left one (handles, guides,
// red points…): they are different accessories, each with its own units.
const SIDES: Record<string, 'DER' | 'IZQ'> = { DER: 'DER', DERECHA: 'DER', DERECHO: 'DER', IZQ: 'IZQ', IZQUIERDA: 'IZQ', IZQUIERDO: 'IZQ' };
export const sideOf = (value: string) => looseText(value).split(' ').map((word) => SIDES[word]).find(Boolean) ?? null;
// Description to compare: «MANIJA PROYECTANTE DER.» and «Manija proyectante
// derecha» are the same accessory.
export const accessoryKey = (value: string) => looseText(value).split(' ').map((word) => SIDES[word] ?? word).join(' ');
// Measures and models in the text: «EMPAQUE DE U 6MM … 100 METROS» and the
// one of 4MM are different accessories however alike they are written.
export const sameNumbers = (a: string, b: string) => {
  const numbers = (value: string) => (value.match(/\d+/g) ?? []).sort().join(' ');
  return numbers(a) === numbers(b);
};
// «COMPONENTES - 2009»: the supplier, then its code of the product.
export const supplierWithoutCode = (value: string) => /^(.*\S)\s+-\s+(?=\S*\d)\S+$/.exec(value.trim())?.[1] ?? value.trim();
const titleKey = (cell: Cell | undefined) => looseText(text(cell)).replace(/\s+/g, '');

// decimals: 2 for a cost; 0 for the public price, always whole pesos.
const money = (cell: Cell, decimals: 0 | 2): { value: string | null; bad: boolean } => {
  const read = readNumber(cell);
  if (read.value === null) return { value: null, bad: false };
  if (!Number.isFinite(read.value) || read.value <= 0 || read.value >= 1e12) return { value: null, bad: true };
  // What rounds to 0 is not a value (it would divide by 0).
  const rounded = Math.round(read.value * 10 ** decimals) / 10 ** decimals;
  if (rounded <= 0) return { value: null, bad: true };
  return { value: String(rounded), bad: false };
};

export function parseAccessoryRows(rows: Cell[][]): { rows: AccessoryRow[]; errors: string[] } {
  let header = -1;
  let columns: Record<'reference' | 'supplier' | 'quantity' | 'color' | 'cost' | 'price', number | null> | null = null;
  for (let r = 0; r < Math.min(rows.length, 30) && !columns; r++) {
    const titles = (rows[r] ?? []).map(titleKey);
    const find = (names: string[]) => {
      const index = titles.findIndex((t) => t.length > 0 && names.includes(t));
      return index >= 0 ? index : null;
    };
    const reference = find(['REFERENCIA', 'REF', 'DESCRIPCION', 'ACCESORIO']);
    const supplier = find(['PROVEEDOR']);
    const cost = find(['VALORBRUTO', 'BRUTO', 'COSTO', 'COSTOUNITARIO']);
    const price = find(['VALORNETO', 'NETO', 'PRECIO', 'PVP', 'PRECIOPUBLICO']);
    if (reference === null || supplier === null || cost === null || price === null) continue;
    header = r;
    columns = { reference, supplier, cost, price, quantity: find(['CANTIDAD', 'CANT', 'UNIDADES', 'STOCK']), color: find(['COLOR', 'ACABADO']) };
  }
  if (!columns) {
    return { rows: [], errors: ['No se encontró la fila de títulos: el Excel debe tener REFERENCIA, PROVEEDOR, VALOR BRUTO y VALOR NETO. Descarga la plantilla y úsala.'] };
  }

  const parsed: AccessoryRow[] = [];
  const errors: string[] = [];
  const at = (row: Cell[], column: number | null) => (column === null ? EMPTY : (row[column] ?? EMPTY));
  for (let r = header + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const referenceText = text(at(row, columns.reference)).replace(/\s+/g, ' ');
    const supplierText = text(at(row, columns.supplier)).replace(/\s+/g, ' ');
    const colorText = text(at(row, columns.color)).replace(/\s+/g, ' ');
    const quantityCell = at(row, columns.quantity);
    const costCell = at(row, columns.cost);
    const priceCell = at(row, columns.price);
    if (!referenceText && !supplierText && !text(quantityCell) && !text(costCell) && !text(priceCell)) continue;
    if (/^TOTAL/i.test(referenceText)) continue;
    if (parsed.length >= MAX_ACCESSORY_ROWS) {
      errors.push(`El archivo tiene más de ${MAX_ACCESSORY_ROWS} renglones: divídelo en varios archivos.`);
      break;
    }
    const issues: AccessoryIssue[] = [];
    if (!referenceText) issues.push({ field: 'reference', message: 'Falta la referencia', blocking: true });
    if (!supplierText) issues.push({ field: 'supplier', message: 'Falta el proveedor', blocking: true });

    const read = readNumber(quantityCell);
    let quantity = 0;
    if (read.value !== null) {
      if (!Number.isInteger(read.value) || read.value < 0 || read.value > 1_000_000) {
        issues.push({ field: 'quantity', message: `Cantidad «${text(quantityCell)}» no es un número entero de unidades`, blocking: true });
      } else quantity = read.value;
    }

    const cost = money(costCell, 2);
    if (cost.value === null) issues.push({ field: 'cost', message: cost.bad ? `Valor bruto «${text(costCell)}» no es un valor válido` : 'Falta el valor bruto (costo sin IVA)', blocking: true });
    const price = money(priceCell, 0);
    if (price.value === null) issues.push({ field: 'price', message: price.bad ? `Valor neto «${text(priceCell)}» no es un valor válido` : 'Falta el valor neto (precio con IVA)', blocking: true });

    parsed.push({ rowNumber: r + 1, referenceText, supplierText, colorText, quantity, cost: cost.value, publicPrice: price.value, issues });
  }
  if (parsed.length === 0 && errors.length === 0) errors.push('El Excel no tiene renglones debajo de la fila de títulos');
  return { rows: parsed, errors };
}

export async function readAccessoryWorkbook(buffer: Buffer): Promise<{ rows: AccessoryRow[]; errors: string[] }> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return { rows: [], errors: ['El archivo no es un Excel (.xlsx) válido'] };
  }
  let first: { rows: AccessoryRow[]; errors: string[] } | null = null;
  for (const sheet of workbook.worksheets) {
    const rows: Cell[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row, number) => {
      const cells: Cell[] = [];
      row.eachCell({ includeEmpty: true }, (cell, column) => {
        // Formulas give their saved result.
        cells[column - 1] = { value: cellValue(cell.value), percent: false };
      });
      rows[number - 1] = cells;
    });
    for (let i = 0; i < rows.length; i++) rows[i] ??= [];
    const result = parseAccessoryRows(rows);
    if (result.rows.length > 0) return result;
    first ??= result;
  }
  return first ?? { rows: [], errors: ['El Excel no tiene hojas'] };
}

export async function buildAccessoryTemplate(catalog: {
  accessories: { code: string; description: string | null; brand: string | null; supplierCode: string | null }[];
  finishes: { code: string; description: string | null }[];
  suppliers: { name: string }[];
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Accesorios sin chip');
  sheet.columns = ACCESSORY_COLUMNS.map((column) => ({ header: column.title, width: column.width }));
  sheet.getRow(1).font = { bold: true };
  ACCESSORY_COLUMNS.forEach((column, index) => {
    sheet.getCell(1, index + 1).note = column.note;
  });
  const help = workbook.addWorksheet('Instrucciones');
  help.getColumn(1).width = 110;
  [
    'Accesorios sin chip — costo, precio y existencias mientras no hay canastas',
    '',
    '1. Una fila por accesorio. No cambies los títulos de la fila 1.',
    '2. REFERENCIA: la descripción del catálogo (hoja Accesorios); también sirve el código interno o el del proveedor. Si no existe, al revisar el archivo puedes crearlo.',
    '    Si tiene lado, escribe DER o IZQ al final (MANIJA PROYECTANTE DER): cada lado es un accesorio aparte, con sus propias unidades.',
    '3. VALOR BRUTO: costo por unidad sin IVA. VALOR NETO: precio de venta al público por unidad, con IVA del 19 %.',
    '4. El costo y el precio se aplican a TODOS los colores del accesorio. Queda habilitado el precio más caro.',
    '5. CANTIDAD: unidades que hay hoy; en blanco o 0 solo carga costo y precio. COLOR: de esas unidades; en blanco, el que elijas al subir.',
    '6. Las unidades se suman a la bodega de accesorios como inventario sin chip. No subas dos veces el mismo archivo.',
  ].forEach((line, index) => {
    help.getCell(index + 1, 1).value = line;
    if (index === 0) help.getCell(1, 1).font = { bold: true, size: 14 };
  });
  const accessories = workbook.addWorksheet('Accesorios');
  accessories.columns = [
    { header: 'Descripción', width: 50 },
    { header: 'Código interno', width: 16 },
    { header: 'Código proveedor', width: 18 },
    { header: 'Marca', width: 20 },
  ];
  accessories.getRow(1).font = { bold: true };
  for (const item of catalog.accessories) accessories.addRow([item.description ?? '', item.code, item.supplierCode ?? '', item.brand ?? '']);
  const colors = workbook.addWorksheet('Colores');
  colors.columns = [
    { header: 'Código', width: 12 },
    { header: 'Descripción', width: 30 },
  ];
  colors.getRow(1).font = { bold: true };
  for (const item of catalog.finishes) colors.addRow([item.code, item.description ?? '']);
  const suppliers = workbook.addWorksheet('Proveedores');
  suppliers.columns = [{ header: 'Proveedor', width: 36 }];
  suppliers.getRow(1).font = { bold: true };
  for (const item of catalog.suppliers) suppliers.addRow([item.name]);
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
