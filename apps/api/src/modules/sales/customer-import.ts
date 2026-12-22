import ExcelJS from 'exceljs';
import { cellValue } from '../packing-lists/packing-list-excel.js';

// Customers exported from the accounting software («CLIENTES SOLUALUMINIOS
// 2026.xlsx», docs/bitacora.md#clientes): one row per third party with its ID
// type and number, name or company name, address, phones, email and city.
// Read once on the server by scripts/import-customers.mjs; the file is never
// stored in the repository (personal data).

export interface CustomerImportRow {
  rowNumber: number;
  name: string;
  taxId: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  active: boolean;
}

export interface CustomerImportResult {
  rows: CustomerImportRow[];
  // Rows left out, with why (row number only: no personal data in logs).
  skipped: { rowNumber: number; reason: string }[];
  // Emails that were not valid (kept empty).
  invalidEmails: number;
  // Values longer than the application accepts (cut to fit).
  shortened: number;
  errors: string[];
}

// The same rule as the application (CustomersService.requireNewTaxId): the
// number before «-» (verification digit), only letters and digits.
export const taxIdBase = (taxId: string) => taxId.split('-')[0].replace(/[^0-9a-z]/gi, '').toLowerCase();

export const nameKey = (name: string) =>
  name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();

const LIMITS = { name: 150, taxId: 30, phone: 40, email: 150, address: 300 };
const EMAIL = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;

type CellText = string | number | null | undefined;

const title = (value: CellText) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase();
const text = (value: CellText) => String(value ?? '').replace(/\s+/g, ' ').trim();

export function parseCustomerRows(rows: CellText[][]): CustomerImportResult {
  const result: CustomerImportResult = { rows: [], skipped: [], invalidEmails: 0, shortened: 0, errors: [] };
  const header = rows.findIndex((row) => (row ?? []).some((cell) => title(cell) === 'IDENTIFICACION'));
  if (header < 0) {
    result.errors.push('No se encontró la fila de títulos (Identificación, Primer Nombre ó Razon Social…)');
    return result;
  }
  const titles = rows[header].map(title);
  const col = (...names: string[]) => titles.findIndex((t) => names.includes(t));
  const c = {
    idType: col('TIPOIDENTIFICACION'),
    id: col('IDENTIFICACION'),
    first: col('PRIMERNOMBREORAZONSOCIAL', 'RAZONSOCIAL', 'NOMBRE'),
    second: col('SEGUNDONOMBRE'),
    surname: col('PRIMERAPELLIDO'),
    surname2: col('SEGUNDOAPELLIDO'),
    kind: col('TIPOTERCERO'),
    active: col('ACTIVO'),
    address: col('DIRECCION'),
    phones: col('TELEFONOS', 'TELEFONO'),
    email: col('EMAIL', 'CORREO'),
    city: col('CIUDADDIRECCION', 'CIUDAD'),
  };
  if (c.id < 0 || c.first < 0) {
    result.errors.push('Faltan las columnas Identificación o Primer Nombre ó Razon Social');
    return result;
  }
  const at = (row: CellText[], index: number) => (index < 0 ? '' : text(row[index]));
  const fit = (value: string | null, limit: number) => {
    if (value === null || value.length <= limit) return value;
    result.shortened += 1;
    return value.slice(0, limit).trim();
  };
  const seen = new Set<string>();
  for (let r = header + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const rowNumber = r + 1;
    const taxId = at(row, c.id).replace(/\s+/g, '');
    if (!taxId && !at(row, c.first)) continue;
    if (c.kind >= 0 && !/cliente/i.test(at(row, c.kind))) {
      result.skipped.push({ rowNumber, reason: 'No es cliente' });
      continue;
    }
    if (!taxId) {
      result.skipped.push({ rowNumber, reason: 'Sin identificación' });
      continue;
    }
    // Generic «Consumidor Final» (222222222222): not a real customer; the
    // counter sales have their own «Mostrador».
    if (/^(\d)\1+$/.test(taxId)) {
      result.skipped.push({ rowNumber, reason: 'Identificación genérica (consumidor final)' });
      continue;
    }
    const base = taxIdBase(taxId);
    if (seen.has(base)) {
      result.skipped.push({ rowNumber, reason: 'Identificación repetida en el archivo' });
      continue;
    }
    seen.add(base);
    const company = /^NIT$/i.test(at(row, c.idType));
    const name = company ? at(row, c.first) : [at(row, c.first), at(row, c.second), at(row, c.surname), at(row, c.surname2)].filter(Boolean).join(' ');
    if (!name) {
      result.skipped.push({ rowNumber, reason: 'Sin nombre' });
      continue;
    }
    // Placeholder phones (1111111111, 0000000) are left empty.
    const phoneText = at(row, c.phones);
    const phone = phoneText && !/^(\d)\1+$/.test(phoneText.replace(/\D/g, '')) ? phoneText : null;
    // The first valid address of the cell, in lower case.
    const candidates = at(row, c.email).split(/[;,\s]+/).filter(Boolean);
    const email = candidates.find((candidate) => EMAIL.test(candidate))?.toLowerCase() ?? null;
    if (candidates.length > 0 && !email) result.invalidEmails += 1;
    // «CL 134A NO 49 44, Bogotá» (the city without its department).
    const street = at(row, c.address);
    const city = at(row, c.city).split(',')[0].trim();
    const address = [street, city].filter(Boolean).join(', ') || null;
    result.rows.push({
      rowNumber,
      name: fit(name, LIMITS.name)!,
      taxId: fit(taxId, LIMITS.taxId)!,
      phone: fit(phone, LIMITS.phone),
      email: email && email.length <= LIMITS.email ? email : null,
      address: fit(address, LIMITS.address),
      active: !/^no$/i.test(at(row, c.active)),
    });
  }
  return result;
}

export async function readCustomersWorkbook(buffer: Buffer): Promise<CustomerImportResult> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return { rows: [], skipped: [], invalidEmails: 0, shortened: 0, errors: ['El archivo no es un Excel (.xlsx) válido'] };
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) return { rows: [], skipped: [], invalidEmails: 0, shortened: 0, errors: ['El Excel no tiene hojas'] };
  const rows: CellText[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row, number) => {
    const cells: CellText[] = [];
    row.eachCell({ includeEmpty: true }, (cell, column) => {
      cells[column - 1] = cellValue(cell.value);
    });
    rows[number - 1] = cells;
  });
  for (let i = 0; i < rows.length; i++) rows[i] ??= [];
  return parseCustomerRows(rows);
}
